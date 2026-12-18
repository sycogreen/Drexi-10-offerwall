import {db,auth} from 'hatchable';
export const access='user'; export const methods=['GET','POST'];
export default async function(req,res){
 const user=await auth.getUser(req); if(!user)return res.status(401).json({error:'Sign in required'});
 const uid=String(user.id),email=String(user.email||'').trim().toLowerCase();
 let {rows:d}=await db.query("SELECT id,name,email,currency_name,coins_per_inr,status,api_key_last4 FROM developers WHERE owner_user_id=$1",[uid]);
 // Email-code authentication proves control of this address. Reattach an existing
 // developer profile if its auth subject changed, instead of attempting a duplicate insert.
 if(!d[0]&&email){
  const legacy=await db.query("SELECT id FROM developers WHERE lower(email)=lower($1) LIMIT 1",[email]);
  if(legacy.rows[0]){
   await db.query("UPDATE developers SET owner_user_id=$1 WHERE id=$2 AND lower(email)=lower($3)",[uid,legacy.rows[0].id,email]);
   d=(await db.query("SELECT id,name,email,currency_name,coins_per_inr,status,api_key_last4 FROM developers WHERE owner_user_id=$1",[uid])).rows;
  }
 }
 if(!d[0]&&req.method==='GET')return res.json({registered:false});
 if(!d[0]&&req.method==='POST'){
  const name=String(req.body.name||req.user.name||'Developer').slice(0,100),email=String(req.user.email||'').toLowerCase();
  if(!email)return res.status(400).json({error:'Verified account email required'});
  const key='drexi_'+crypto.randomUUID().replaceAll('-',''),hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(key));
  const hex=Array.from(new Uint8Array(hash)).map(x=>x.toString(16).padStart(2,'0')).join('');
  const ins=await db.query("INSERT INTO developers(name,email,api_key_hash,owner_user_id,api_key_last4) VALUES($1,$2,$3,$4,$5) ON CONFLICT(owner_user_id) DO NOTHING RETURNING id,name,email,currency_name,coins_per_inr,status,api_key_last4",[name,email,hex,uid,key.slice(-4)]);
  d=ins.rows.length?ins.rows:(await db.query("SELECT id,name,email,currency_name,coins_per_inr,status,api_key_last4 FROM developers WHERE owner_user_id=$1",[uid])).rows;
  const dev=d[0],appToken='app_'+crypto.randomUUID().replaceAll('-',''),identitySecret=Array.from(crypto.getRandomValues(new Uint8Array(32))).map(x=>x.toString(16).padStart(2,'0')).join('');
  await db.query("INSERT INTO developer_apps(developer_id,app_name,app_token,currency_name,coins_per_inr,user_identity_secret) VALUES($1,'My First App',$2,$3,$4,$5)",[dev.id,appToken,dev.currency_name,dev.coins_per_inr,identitySecret]);
  return res.json({registered:true,developer:dev,one_time_api_key:key,notice:'Copy your API key and identity signing secret; the API key is shown once.'});
 }
 const dev=d[0];if(!dev)return res.json({registered:false});
 const {rows:apps}=await db.query("SELECT id,app_name,package_name,app_token,currency_name,coins_per_inr,postback_url,postback_secret,user_identity_secret,coin_name_singular,coin_name_plural,platform,bonus_coins_per_inr,redirect_url,redirect_mode,status,created_at FROM developer_apps WHERE developer_id=$1 ORDER BY id",[dev.id]);
 const {rows:stats}=await db.query("SELECT COALESCE(sum(developer_payout_inr),0) earnings_inr,count(*) conversions,COALESCE(sum(reward_coins),0) reward_coins FROM conversions WHERE app_id IN (SELECT id FROM developer_apps WHERE developer_id=$1) AND status='approved'",[dev.id]);
 const {rows:logs}=await db.query("SELECT cv.click_id,o.title,cv.status,cv.reward_coins,cv.developer_payout_inr,cv.created_at FROM conversions cv JOIN offers o ON o.id=cv.offer_id WHERE cv.app_id IN (SELECT id FROM developer_apps WHERE developer_id=$1) ORDER BY cv.created_at DESC LIMIT 50",[dev.id]);
 const {rows:postbacks}=await db.query("SELECT p.id,p.provider,p.click_id,p.event_type,p.accepted,p.http_status,p.detail,p.created_at FROM postback_logs p WHERE p.click_id IN (SELECT cl.click_id FROM offer_clicks cl JOIN developer_apps a ON a.id=cl.app_id WHERE a.developer_id=$1) ORDER BY p.created_at DESC LIMIT 100",[dev.id]);
 res.json({registered:true,developer:dev,apps,stats:stats[0],conversions:logs,postbacks});
}