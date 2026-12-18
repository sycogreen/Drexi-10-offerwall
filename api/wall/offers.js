import {db} from 'hatchable';
export const access='public'; export const methods=['GET'];
async function signedIdentity(app,userId,ts,sig){
  const stamp=Number(ts),now=Math.floor(Date.now()/1000);
  if(!Number.isInteger(stamp)||Math.abs(now-stamp)>300||!app.user_identity_secret||!sig)return false;
  const key=await crypto.subtle.importKey('raw',new TextEncoder().encode(app.user_identity_secret),{name:'HMAC',hash:'SHA-256'},false,['sign']);
  const raw=app.app_token+'.'+userId+'.'+stamp;
  const bytes=new Uint8Array(await crypto.subtle.sign('HMAC',key,new TextEncoder().encode(raw)));
  const expected=Array.from(bytes).map(x=>x.toString(16).padStart(2,'0')).join('');
  const a=expected.toLowerCase(),b=String(sig).toLowerCase();let diff=a.length^b.length;
  for(let i=0;i<Math.max(a.length,b.length);i++)diff|=(a.charCodeAt(i)||0)^(b.charCodeAt(i)||0);
  return diff===0;
}
export default async function(req,res){
  const appToken=String(req.query.app_token||''),userId=String(req.query.user_id||'').slice(0,160),ts=String(req.query.ts||''),sig=String(req.query.sig||'');
  if(!appToken||!userId||!ts||!sig)return res.status(401).json({error:'signed_identity_required'});
  const {rows:apps}=await db.query("SELECT id,app_token,app_name,currency_name,coins_per_inr,user_identity_secret,status FROM developer_apps WHERE app_token=$1",[appToken]);
  const app=apps[0];if(!app||app.status!=='active')return res.status(403).json({error:'app_unavailable'});
  if(!await signedIdentity(app,userId,ts,sig))return res.status(401).json({error:'invalid_or_expired_user_signature'});
  const {rows}=await db.query(`SELECT o.id,o.title,o.description,o.task_type,o.category,o.min_dwell_seconds,round(o.advertiser_payout_inr*(1-o.platform_margin_pct/100),2) AS developer_reward_inr
    FROM offers o JOIN campaigns c ON c.id=o.campaign_id
    WHERE o.status='active' AND c.status='active' AND o.country_code='IN'
      AND (o.total_cap IS NULL OR o.conversions<o.total_cap)
      AND (c.total_cap IS NULL OR c.conversions<c.total_cap)
      AND (c.total_budget_inr IS NULL OR c.spent_inr<c.total_budget_inr)
    ORDER BY o.created_at DESC`);
  const offers=rows.map((o,i)=>({id:o.id,title:o.title,description:o.description,task_type:o.task_type,category:o.category,min_dwell_seconds:o.min_dwell_seconds,reward_coins:Math.floor(Number(o.developer_reward_inr||0)*Number(app.coins_per_inr)),featured:i===0,steps:[o.task_type.replaceAll('_',' '),'Complete partner requirements','Wait for verification']}));
  const {rows:history}=await db.query(`SELECT cl.click_id,cl.offer_id,o.title,cl.status,cl.clicked_at AS created_at,COALESCE(cv.reward_coins,0)::bigint reward_coins,COALESCE(cv.developer_payout_inr,0) developer_payout_inr
    FROM offer_clicks cl JOIN offers o ON o.id=cl.offer_id LEFT JOIN conversions cv ON cv.click_id=cl.click_id
    WHERE cl.app_id=$1 AND cl.user_id=$2 ORDER BY cl.clicked_at DESC LIMIT 50`,[app.id,userId]);
  const {rows:earned}=await db.query("SELECT COALESCE(sum(reward_coins),0)::bigint coins FROM conversions WHERE app_id=$1 AND user_id=$2 AND status='approved'",[app.id,userId]);
  res.setHeader('cache-control','no-store');
  res.json({app:{id:app.id,name:app.app_name,currency_name:app.currency_name},earned_coins:earned[0].coins,offers:offers.map(o=>({...o,reward_coins:Math.floor(Number(o.reward_coins||0))})),history});
}