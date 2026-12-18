import {db,auth} from 'hatchable';
export const access='user'; export const methods=['POST'];
export default async function(req,res){
 const u=await auth.getUser(req);if(!u)return res.status(401).json({error:'Sign in required'});
 const d=(await db.query("SELECT id FROM developers WHERE owner_user_id=$1",[String(u.id)])).rows[0];if(!d)return res.status(403).json({error:'Developer account required'});
 const action=String(req.body?.action||'');
 if(action==='rotate_api_key'){
  const key='drexi_'+crypto.randomUUID().replaceAll('-',''),digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(key)),hash=Array.from(new Uint8Array(digest)).map(x=>x.toString(16).padStart(2,'0')).join('');
  await db.query("UPDATE developers SET api_key_hash=$1,api_key_last4=$2 WHERE id=$3",[hash,key.slice(-4),d.id]);
  return res.json({ok:true,api_key:key,notice:'Copy this key now. It will not be shown again.'});
 }
 if(action==='rotate_identity_secret'){
  const secret=Array.from(crypto.getRandomValues(new Uint8Array(32))).map(x=>x.toString(16).padStart(2,'0')).join('');
  await db.query("UPDATE developer_apps SET user_identity_secret=$1 WHERE id=$2 AND developer_id=$3",[secret,Number(req.body.app_id),d.id]);
  return res.json({ok:true,identity_secret:secret,notice:'Update your app server immediately; previous signatures will stop validating.'});
 }
 return res.status(400).json({error:'Unknown credential action'});
}