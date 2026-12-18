-- Atomic conversion state machine and durable developer callback outbox.
ALTER TABLE developer_apps ADD COLUMN IF NOT EXISTS user_identity_secret text;
ALTER TABLE developer_apps ADD COLUMN IF NOT EXISTS api_key_hash text;
ALTER TABLE developer_apps ADD COLUMN IF NOT EXISTS api_key_last4 text;
ALTER TABLE offer_clicks ADD COLUMN IF NOT EXISTS conversion_key text;
ALTER TABLE offers ADD CONSTRAINT offers_platform_margin_min_50 CHECK (platform_margin_pct >= 50 AND platform_margin_pct <= 100);
CREATE UNIQUE INDEX IF NOT EXISTS conversions_click_id_unique_hardening ON conversions(click_id);
CREATE UNIQUE INDEX IF NOT EXISTS ledger_entries_idempotency_unique_hardening ON ledger_entries(idempotency_key);
CREATE TABLE IF NOT EXISTS developer_webhook_outbox (
  id bigserial PRIMARY KEY,
  event_key text NOT NULL UNIQUE,
  app_id bigint NOT NULL REFERENCES developer_apps(id),
  conversion_id bigint REFERENCES conversions(id),
  endpoint text NOT NULL,
  payload jsonb NOT NULL,
  event_type text NOT NULL DEFAULT 'conversion',
  status text NOT NULL DEFAULT 'pending',
  attempts integer NOT NULL DEFAULT 0,
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  last_error text,
  delivered_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_developer_webhook_outbox_pending ON developer_webhook_outbox(status,next_attempt_at);

CREATE OR REPLACE FUNCTION drexi_apply_conversion(p_click_id text)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE
  v_click offer_clicks%ROWTYPE;
  v_offer offers%ROWTYPE;
  v_campaign campaigns%ROWTYPE;
  v_app developer_apps%ROWTYPE;
  v_conv conversions%ROWTYPE;
  v_gross numeric(14,2);
  v_margin numeric(14,2);
  v_payout numeric(14,2);
  v_coins bigint;
  v_user_count integer;
  v_day_offer integer;
  v_day_campaign integer;
  v_day_spend numeric(14,2);
BEGIN
  SELECT * INTO v_click FROM offer_clicks WHERE click_id=p_click_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'code','unknown_click'); END IF;
  SELECT * INTO v_offer FROM offers WHERE id=v_click.offer_id;
  SELECT * INTO v_campaign FROM campaigns WHERE id=v_offer.campaign_id FOR UPDATE;
  SELECT * INTO v_offer FROM offers WHERE id=v_click.offer_id FOR UPDATE;
  SELECT * INTO v_app FROM developer_apps WHERE id=v_click.app_id FOR UPDATE;
  SELECT * INTO v_click FROM offer_clicks WHERE click_id=p_click_id FOR UPDATE;

  IF EXISTS (SELECT 1 FROM conversions WHERE click_id=p_click_id) OR v_click.status='converted' THEN
    RETURN jsonb_build_object('ok',true,'duplicate',true);
  END IF;
  IF v_click.status<>'clicked' OR v_click.expires_at<=now()
     OR v_offer.status<>'active' OR v_campaign.status<>'active' OR v_app.status<>'active' THEN
    RETURN jsonb_build_object('ok',false,'code','expired_or_inactive');
  END IF;
  IF extract(epoch FROM (now()-v_click.clicked_at)) < v_offer.min_dwell_seconds THEN
    RETURN jsonb_build_object('ok',false,'code','minimum_dwell_not_met');
  END IF;

  SELECT count(*) INTO v_user_count FROM conversions
    WHERE app_id=v_click.app_id AND user_id=v_click.user_id AND offer_id=v_click.offer_id
      AND created_at>now()-interval '24 hours' AND status='approved';
  IF v_user_count>=v_offer.per_user_cap THEN RETURN jsonb_build_object('ok',false,'code','per_user_cap'); END IF;

  SELECT count(*) INTO v_day_offer FROM conversions
    WHERE offer_id=v_offer.id AND created_at>=date_trunc('day',now()) AND status='approved';
  IF v_offer.daily_cap IS NOT NULL AND v_day_offer>=v_offer.daily_cap THEN
    RETURN jsonb_build_object('ok',false,'code','offer_daily_cap');
  END IF;
  IF v_offer.total_cap IS NOT NULL AND v_offer.conversions>=v_offer.total_cap THEN
    RETURN jsonb_build_object('ok',false,'code','offer_total_cap');
  END IF;

  SELECT count(*),COALESCE(sum(cv.advertiser_value_inr),0) INTO v_day_campaign,v_day_spend
    FROM conversions cv JOIN offers oo ON oo.id=cv.offer_id
    WHERE oo.campaign_id=v_campaign.id AND cv.created_at>=date_trunc('day',now()) AND cv.status='approved';
  IF v_campaign.daily_cap IS NOT NULL AND v_day_campaign>=v_campaign.daily_cap THEN
    RETURN jsonb_build_object('ok',false,'code','campaign_daily_cap');
  END IF;
  IF v_campaign.total_cap IS NOT NULL AND v_campaign.conversions>=v_campaign.total_cap THEN
    RETURN jsonb_build_object('ok',false,'code','campaign_total_cap');
  END IF;

  v_gross:=v_offer.advertiser_payout_inr;
  IF v_campaign.total_budget_inr IS NOT NULL AND v_campaign.spent_inr+v_gross>v_campaign.total_budget_inr THEN
    RETURN jsonb_build_object('ok',false,'code','campaign_total_budget');
  END IF;
  IF v_campaign.daily_budget_inr IS NOT NULL AND v_day_spend+v_gross>v_campaign.daily_budget_inr THEN
    RETURN jsonb_build_object('ok',false,'code','campaign_daily_budget');
  END IF;

  v_margin:=round(v_gross*v_offer.platform_margin_pct/100,2);
  v_payout:=round(v_gross*(1-v_offer.platform_margin_pct/100),2);
  v_coins:=floor(v_payout*v_app.coins_per_inr)::bigint;

  INSERT INTO conversions(click_id,app_id,user_id,offer_id,advertiser_value_inr,platform_margin_inr,developer_payout_inr,reward_coins,status)
    VALUES(p_click_id,v_click.app_id,v_click.user_id,v_click.offer_id,v_gross,v_margin,v_payout,v_coins,'approved')
    RETURNING * INTO v_conv;

  UPDATE offer_clicks SET status='converted',conversion_key=p_click_id WHERE click_id=p_click_id;
  UPDATE offers SET conversions=conversions+1 WHERE id=v_offer.id;
  UPDATE campaigns SET conversions=conversions+1,spent_inr=spent_inr+v_gross,
    status=CASE WHEN (total_cap IS NOT NULL AND conversions+1>=total_cap)
      OR (total_budget_inr IS NOT NULL AND spent_inr+v_gross>=total_budget_inr)
      OR (daily_cap IS NOT NULL AND v_day_campaign+1>=daily_cap)
      OR (daily_budget_inr IS NOT NULL AND v_day_spend+v_gross>=daily_budget_inr)
      THEN 'paused' ELSE status END
    WHERE id=v_campaign.id;

  INSERT INTO ledger_entries(idempotency_key,conversion_id,app_id,user_id,entry_type,amount_inr,reward_coins,metadata)
    VALUES('dev:'||p_click_id,v_conv.id,v_click.app_id,v_click.user_id,'developer_credit',v_payout,v_coins,jsonb_build_object('click_id',p_click_id));
  INSERT INTO ledger_entries(idempotency_key,conversion_id,app_id,user_id,entry_type,amount_inr,reward_coins,metadata)
    VALUES('margin:'||p_click_id,v_conv.id,v_click.app_id,v_click.user_id,'platform_margin',v_margin,0,jsonb_build_object('click_id',p_click_id));

  IF v_app.postback_url IS NOT NULL AND v_app.postback_url LIKE 'https://%' THEN
    INSERT INTO developer_webhook_outbox(event_key,app_id,conversion_id,endpoint,payload,event_type)
    VALUES('conversion:'||p_click_id,v_app.id,v_conv.id,v_app.postback_url,
      jsonb_build_object('event','conversion','status','approved','click_id',p_click_id,'reward_coins',v_coins,'payout_inr',v_payout),'conversion')
    ON CONFLICT(event_key) DO NOTHING;
  END IF;
  INSERT INTO postback_logs(provider,click_id,event_type,accepted,http_status,detail)
    VALUES('partner',p_click_id,'conversion',true,200,'conversion committed atomically');
  RETURN jsonb_build_object('ok',true,'click_id',p_click_id,'conversion_id',v_conv.id,'reward_coins',v_coins,'payout_inr',v_payout,'platform_margin_inr',v_margin);
END; $$;

CREATE OR REPLACE FUNCTION drexi_reverse_conversion(p_click_id text)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE v_conv conversions%ROWTYPE; v_offer offers%ROWTYPE; v_campaign campaigns%ROWTYPE; v_app developer_apps%ROWTYPE;
BEGIN
  SELECT * INTO v_conv FROM conversions WHERE click_id=p_click_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'code','unknown_conversion'); END IF;
  SELECT * INTO v_offer FROM offers WHERE id=v_conv.offer_id;
  SELECT * INTO v_campaign FROM campaigns WHERE id=v_offer.campaign_id FOR UPDATE;
  SELECT * INTO v_offer FROM offers WHERE id=v_conv.offer_id FOR UPDATE;
  SELECT * INTO v_app FROM developer_apps WHERE id=v_conv.app_id;
  SELECT * INTO v_conv FROM conversions WHERE id=v_conv.id FOR UPDATE;
  IF v_conv.status='reversed' THEN RETURN jsonb_build_object('ok',true,'duplicate',true); END IF;
  UPDATE conversions SET status='reversed',reversed_at=now() WHERE id=v_conv.id AND status='approved';
  IF NOT FOUND THEN RETURN jsonb_build_object('ok',true,'duplicate',true); END IF;
  UPDATE offer_clicks SET status='reversed' WHERE click_id=p_click_id;
  UPDATE offers SET conversions=greatest(0,conversions-1) WHERE id=v_offer.id;
  UPDATE campaigns SET conversions=greatest(0,conversions-1),spent_inr=greatest(0,spent_inr-v_conv.advertiser_value_inr) WHERE id=v_campaign.id;
  INSERT INTO ledger_entries(idempotency_key,conversion_id,app_id,user_id,entry_type,amount_inr,reward_coins,metadata)
    VALUES('reversal:'||p_click_id,v_conv.id,v_conv.app_id,v_conv.user_id,'chargeback_debit',-v_conv.developer_payout_inr,-v_conv.reward_coins,jsonb_build_object('click_id',p_click_id))
    ON CONFLICT(idempotency_key) DO NOTHING;
  INSERT INTO ledger_entries(idempotency_key,conversion_id,app_id,user_id,entry_type,amount_inr,reward_coins,metadata)
    VALUES('margin-reversal:'||p_click_id,v_conv.id,v_conv.app_id,v_conv.user_id,'margin_reversal',-v_conv.platform_margin_inr,0,jsonb_build_object('click_id',p_click_id))
    ON CONFLICT(idempotency_key) DO NOTHING;
  IF v_app.postback_url IS NOT NULL AND v_app.postback_url LIKE 'https://%' THEN
    INSERT INTO developer_webhook_outbox(event_key,app_id,conversion_id,endpoint,payload,event_type)
    VALUES('reversal:'||p_click_id,v_app.id,v_conv.id,v_app.postback_url,
      jsonb_build_object('event','reversal','status','reversed','click_id',p_click_id,'reward_coins',-v_conv.reward_coins,'payout_inr',-v_conv.developer_payout_inr),'reversal')
    ON CONFLICT(event_key) DO NOTHING;
  END IF;
  INSERT INTO postback_logs(provider,click_id,event_type,accepted,http_status,detail)
    VALUES('partner',p_click_id,'reversal',true,200,'reversal committed atomically');
  RETURN jsonb_build_object('ok',true,'reversed',true);
END; $$;
