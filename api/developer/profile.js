import {db,auth} from 'hatchable';
export const access='user'; export const methods=['GET','POST'];
export default async function(req,res){
 const u=await auth.getUser(req); if(!u)return res.status(401).json({error:'Sign in required'});
 if(req.method==='GET'){
  const {rows}=await db.query("SELECT id,name,email,studio_name,phone,address,city,state,country,payment_upi_id,bank_account_name,bank_account_last4,bank_ifsc,bank_name,status,api_key_last4 FROM developers WHERE owner_user_id=$1",[String(u.id)]);
  if(!rows[0])return res.status(404).json({error:'Developer account not found'});
  return res.json({profile:rows[0]});
 }
 const b=req.body||{},v=[String(b.name||'').trim().slice(0,100),String(b.studio_name||'').trim().slice(0,120),String(b.phone||'').trim().slice(0,30),String(b.address||'').trim().slice(0,240),String(b.city||'').trim().slice(0,80),String(b.state||'').trim().slice(0,80),String(b.country||'India').trim().slice(0,80),String(b.payment_upi_id||'').trim().slice(0,120),String(b.bank_account_name||'').trim().slice(0,120),String(b.bank_account_last4||'').replace(/[^0-9]/g,'').slice(-4),String(b.bank_ifsc||'').trim().toUpperCase().slice(0,15),String(b.bank_name||'').trim().slice(0,120)];
 if(v[9]&&!/^\d{4}$/.test(v[9]))return res.status(400).json({error:'Enter only the last four account digits'});
 const {rows}=await db.query("UPDATE developers SET name=COALESCE(NULLIF($1,''),name),studio_name=$2,phone=$3,address=$4,city=$5,state=$6,country=$7,payment_upi_id=$8,bank_account_name=$9,bank_account_last4=$10,bank_ifsc=$11,bank_name=$12 WHERE owner_user_id=$13 RETURNING id,name,email,studio_name,phone,address,city,state,country,payment_upi_id,bank_account_name,bank_account_last4,bank_ifsc,bank_name,status,api_key_last4",[...v,String(u.id)]);
 if(!rows[0])return res.status(404).json({error:'Developer account not found'});
 res.json({ok:true,profile:rows[0],notice:'Only the last four bank-account digits are stored here. Do not submit full bank account numbers.'});
}