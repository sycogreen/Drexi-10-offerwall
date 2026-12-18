import {db,auth} from 'hatchable';
export const access='public'; export const methods=['POST'];
export default async function(req,res){
 const body=req.body||{},id=Number(body.app_id),name=String(body.app_name||'').trim().slice(0,100),pkg=String(body.package_name||'').trim().slice(0,180),currency=String(body.currency_name||'Coins').slice(0,40),rate=Number(body.coins_per_inr),url=String(body.postback_url||''),secret=String(body.postback_secret||''),singular=String(body.coin_name_singular||'coin').slice(0,24),plural=String(body.coin_name_plural||'coins').slice(0,24),platform=String(body.platform||'android'),bonus=Number(body.bonus_coins_per_inr||0),redirect=String(body.redirect_url||''),redirectMode=String(body.redirect_mode||'default');
 if(!Number.isInteger(id)||!Number.isFinite(rate)||rate<=0||rate>1000000)return res.status(400).json({error:'Invalid app or coin conversion rate'});
 if(url){try{if(new URL(url).protocol!=='https:')throw 0;}catch{return res.status(400).json({error:'Developer postback URL must use HTTPS'});}}
 if(redirect){try{if(new URL(redirect).protocol!=='https:')throw 0;}catch{return res.status(400).json({error:'Redirect URL must use HTTPS'});}}
 if(!['android','ios','web','other'].includes(platform)||!['default','app','custom'].includes(redirectMode)||!Number.isFinite(bonus)||bonus<0||bonus>1000000)return res.status(400).json({error:'Invalid app preferences'});
 let developerId=null;
 const user=await auth.getUser(req);
 if(user){
   const d=await db.query("SELECT id FROM developers WHERE owner_user_id=$1",[String(user.id)]);
   developerId=d.rows[0]?.id||null;
 }
 if(!developerId){
   const key=String(req.headers['x-developer-api-key']||'');
   if(!key)return res.status(401).json({error:'Sign in or provide X-Developer-API-Key'});
   const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(key));
   const hash=Array.from(new Uint8Array(digest)).map(x=>x.toString(16).padStart(2,'0')).join('');
   const d=await db.query("SELECT id FROM developers WHERE api_key_hash=$1 AND status='active'",[hash]);
   developerId=d.rows[0]?.id||null;
 }
 if(!developerId)return res.status(401).json({error:'Invalid developer credentials'});
 const r=await db.query("UPDATE developer_apps SET app_name=COALESCE(NULLIF($1,''),app_name),package_name=NULLIF($2,''),currency_name=$3,coins_per_inr=$4,postback_url=$5,postback_secret=COALESCE(NULLIF($7,''),postback_secret),coin_name_singular=$9,coin_name_plural=$10,platform=$11,bonus_coins_per_inr=$12,redirect_url=NULLIF($13,''),redirect_mode=$14 WHERE id=$6 AND developer_id=$8 RETURNING id,app_name,package_name,currency_name,coins_per_inr,postback_url,coin_name_singular,coin_name_plural,platform,bonus_coins_per_inr,redirect_url,redirect_mode",[name,pkg,currency,rate,url||null,id,secret,developerId,singular,plural,platform,bonus,redirect,redirectMode]);
 if(!r.rowCount)return res.status(404).json({error:'App not found'});
 res.json({ok:true,app:r.rows[0]});
}