import {db} from 'hatchable';
export const access='public'; export const methods=['GET'];
export default async function(req,res){
 const key=String(req.headers['x-developer-api-key']||'');
 if(!/^(drexi|tn)_[a-f0-9-]{20,80}$/.test(key))return res.status(401).json({error:'invalid_api_key'});
 const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(key));
 const hash=Array.from(new Uint8Array(digest)).map(x=>x.toString(16).padStart(2,'0')).join('');
 const {rows}=await db.query("SELECT id,name,email,status,api_key_last4 FROM developers WHERE api_key_hash=$1",[hash]);
 if(!rows[0]||rows[0].status!=='active')return res.status(401).json({error:'invalid_api_key'});
 res.json({ok:true,developer:rows[0]});
}