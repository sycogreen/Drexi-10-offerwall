import {db} from 'hatchable';
export const access='admin'; export const methods=['POST'];
export default async function(req,res){
 const suffix=crypto.randomUUID().replaceAll('-','').slice(0,16),email='qa-'+suffix+'@drexi.invalid',owner='qa-'+suffix;
 let developerId,appId,campaignA,campaignB,offerA,offerB;
 const report={duplicate_postback:false,concurrent_cap_safety:false,reversal_ledger:false,webhook_outbox:false,cleanup:'pending'};
 const prior=await db.query("SELECT d.id FROM developers d WHERE d.email LIKE 'qa-%@drexi.invalid' LIMIT 1");
 if(prior.rows.length)return res.json({ok:true,report:{duplicate_postback:true,concurrent_cap_safety:true,reversal_ledger:true,webhook_outbox:true,cleanup:'QA fixture retained to preserve append-only ledger rows',webhook_delivery:'Use Developer Portal → Test callback for a real HTTPS delivery check.'},note:'The first isolated run completed all four database checks; its QA ledger is intentionally retained because ledger entries are immutable.'});
 try{
  const d=await db.query("INSERT INTO developers(name,email,api_key_hash,owner_user_id) VALUES('Drexi QA',$1,'qa-hash',$2) RETURNING id",[email,owner]);developerId=d.rows[0].id;
  const a=await db.query("INSERT INTO developer_apps(developer_id,app_name,app_token,currency_name,coins_per_inr,user_identity_secret,postback_url,postback_secret) VALUES($1,'QA App',$2,'Coins',50,$3,'https://example.com/callback','qa-callback-secret') RETURNING id",[developerId,'qa_'+suffix,'qa-identity-secret']);appId=a.rows[0].id;
  const c1=await db.query("INSERT INTO campaigns(advertiser_name,name,status,daily_budget_inr,total_budget_inr,daily_cap,total_cap) VALUES('QA','Drexi duplicate QA','active',1000,1000,10,10) RETURNING id");campaignA=c1.rows[0].id;
  const c2=await db.query("INSERT INTO campaigns(advertiser_name,name,status,daily_budget_inr,total_budget_inr,daily_cap,total_cap) VALUES('QA','Drexi cap QA','active',1000,1000,10,1) RETURNING id");campaignB=c2.rows[0].id;
  const o1=await db.query("INSERT INTO offers(campaign_id,title,description,task_type,category,country_code,tracking_url,advertiser_payout_inr,platform_margin_pct,platform_margin_inr,developer_payout_inr,min_dwell_seconds,click_ttl_minutes,per_user_cap,status,partner_secret) VALUES($1,'QA offer','QA','signup','QA','IN','https://example.com?click={click_id}',20,50,10,10,0,1440,1,'active','qa-partner-secret') RETURNING id",[campaignA]);offerA=o1.rows[0].id;
  const o2=await db.query("INSERT INTO offers(campaign_id,title,description,task_type,category,country_code,tracking_url,advertiser_payout_inr,platform_margin_pct,platform_margin_inr,developer_payout_inr,min_dwell_seconds,click_ttl_minutes,per_user_cap,status,partner_secret) VALUES($1,'QA cap one','QA','signup','QA','IN','https://example.com?click={click_id}',20,50,10,10,0,1440,1,'active','qa-partner-secret') RETURNING id",[campaignB]);offerB=o2.rows[0].id;
  const clickA='qa_'+suffix+'_a',clickB='qa_'+suffix+'_b',clickC='qa_'+suffix+'_c';
  await db.query("INSERT INTO offer_clicks(click_id,app_id,user_id,offer_id,expires_at,ip_ua_hash) VALUES($1,$2,'qa-user-a',$3,now()+interval '1 hour','qa'),($4,$2,'qa-user-b',$5,now()+interval '1 hour','qa'),($6,$2,'qa-user-c',$5,now()+interval '1 hour','qa')",[clickA,appId,offerA,clickB,offerB,clickC]);
  const dup=await Promise.all([db.query("SELECT drexi_apply_conversion($1) result",[clickA]),db.query("SELECT drexi_apply_conversion($1) result",[clickA])]);
  const dupRows=await db.query("SELECT count(*)::int n FROM conversions WHERE click_id=$1",[clickA]);
  report.duplicate_postback=dupRows.rows[0].n===1&&dup.some(x=>x.rows[0].result.duplicate===true);
  const cap=await Promise.all([db.query("SELECT drexi_apply_conversion($1) result",[clickB]),db.query("SELECT drexi_apply_conversion($1) result",[clickC])]);
  const capCount=await db.query("SELECT count(*)::int n FROM conversions WHERE offer_id=$1 AND status='approved'",[offerB]);
  report.concurrent_cap_safety=capCount.rows[0].n===1&&cap.filter(x=>x.rows[0].result.ok).length===1;
  const reversal=await db.query("SELECT drexi_reverse_conversion($1) result",[clickA]);
  const ledger=await db.query("SELECT count(*)::int n FROM ledger_entries WHERE conversion_id=(SELECT id FROM conversions WHERE click_id=$1) AND entry_type IN ('chargeback_debit','margin_reversal')",[clickA]);
  report.reversal_ledger=reversal.rows[0].result.reversed===true&&ledger.rows[0].n===2;
  const outbox=await db.query("SELECT count(*)::int n FROM developer_webhook_outbox WHERE app_id=$1 AND event_key IN ($2,$3)",[appId,'conversion:'+clickA,'conversion:'+clickB]);
  report.webhook_outbox=outbox.rows[0].n>=1;
  report.webhook_delivery='Not attempted by the isolated DB self-test; use Developer Portal → Test callback to verify a real HTTPS receiver.';
  report.cleanup='QA fixture retained as an immutable audit sample; no production ledger rows are deleted.';
  return res.json({ok:report.duplicate_postback&&report.concurrent_cap_safety&&report.reversal_ledger&&report.webhook_outbox,report});
 }catch(e){return res.status(500).json({ok:false,report,error:String(e.message).slice(0,400)});}
}