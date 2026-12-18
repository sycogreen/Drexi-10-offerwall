import {db} from 'hatchable';
export const access='public'; export const methods=['POST'];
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
  const b=req.body||{},appToken=String(b.app_token||''),userId=String(b.user_id||'').slice(0,160),ts=String(b.ts||''),sig=String(b.sig||''),offerId=Number(b.offer_id);
  if(!appToken||!userId||!ts||!sig||!Number.isInteger(offerId))return res.status(400).json({error:'signed_identity_and_offer_required'});
  const {rows:apps}=await db.query("SELECT id,app_token,user_identity_secret,status FROM developer_apps WHERE app_token=$1",[appToken]);
  const app=apps[0];if(!app||app.status!=='active')return res.status(403).json({error:'app_unavailable'});
  if(!await signedIdentity(app,userId,ts,sig))return res.status(401).json({error:'invalid_or_expired_user_signature'});
  const {rows}=await db.query(`SELECT o.*,c.status campaign_status,c.spent_inr,c.total_budget_inr,c.daily_budget_inr
    FROM offers o JOIN campaigns c ON c.id=o.campaign_id
    WHERE o.id=$1 AND o.status='active'`,[offerId]);
  const offer=rows[0];if(!offer||offer.campaign_status!=='active')return res.status(404).json({error:'offer_unavailable'});
  const clickId=crypto.randomUUID(),ua=String(req.headers['user-agent']||'').slice(0,300),ip=String(req.headers['x-forwarded-for']||'').split(',')[0];
  const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(ip+'|'+ua));
  const hash=Array.from(new Uint8Array(digest)).map(x=>x.toString(16).padStart(2,'0')).join('');
  await db.query(`INSERT INTO offer_clicks(click_id,app_id,user_id,offer_id,expires_at,ip_ua_hash)
    VALUES($1,$2,$3,$4,now()+make_interval(mins=>$5::int),$6)`,[clickId,app.id,userId,offerId,Number(offer.click_ttl_minutes),hash]);
  const target=String(offer.tracking_url).replaceAll('{click_id}',encodeURIComponent(clickId));
  try{const url=new URL(target);if(url.protocol!=='https:')throw new Error('HTTPS required');return res.json({click_id:clickId,redirect_url:url.toString()});}
  catch(e){await db.query("UPDATE offer_clicks SET status='rejected' WHERE click_id=$1",[clickId]);return res.status(500).json({error:'invalid_tracking_url'});}
}