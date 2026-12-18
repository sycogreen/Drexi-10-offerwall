import {db,auth} from 'hatchable';
export const access='user'; export const methods=['POST'];
export default async function(req,res){
 const user=req.user,developer=(await db.query("SELECT id FROM developers WHERE owner_user_id=$1 AND status='active'",[String(user.id)])).rows[0];
 if(!developer)return res.status(403).json({error:'Register as a developer first'});
 const name=String(req.body.app_name||'').trim().slice(0,100),pkg=String(req.body.package_name||'').trim().slice(0,180),currency=String(req.body.currency_name||'Coins').trim().slice(0,40),rate=Number(req.body.coins_per_inr||50);
 if(!name||!Number.isFinite(rate)||rate<=0||rate>1000000)return res.status(400).json({error:'App name and a valid positive coin conversion rate are required'});
 const token='app_'+crypto.randomUUID().replaceAll('-',''),secret=Array.from(crypto.getRandomValues(new Uint8Array(32))).map(x=>x.toString(16).padStart(2,'0')).join('');
 const r=await db.query("INSERT INTO developer_apps(developer_id,app_name,package_name,app_token,currency_name,coins_per_inr,user_identity_secret) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING id,app_name,package_name,app_token,currency_name,coins_per_inr,user_identity_secret,status,created_at",[developer.id,name,pkg||null,token,currency,rate,secret]);
 res.status(201).json({ok:true,app:r.rows[0]});
}