import {db,auth} from 'hatchable';
export const access='user'; export const methods=['POST'];
export default async function(req,res){
 const u=await auth.getUser(req);if(!u)return res.status(401).json({error:'Sign in required'});
 const b=req.body||{},id=Number(b.app_id),name=String(b.app_name||'').trim().slice(0,100),pkg=String(b.package_name||'').trim().slice(0,180),platform=String(b.platform||'android'),status=String(b.status||'active'),test=Boolean(b.test_mode),logo=String(b.app_logo_data||'');
 if(!Number.isInteger(id)||!name||!['android','web','ios'].includes(platform)||!['active','paused'].includes(status))return res.status(400).json({error:'Invalid app settings'});
 if(logo&&(!/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(logo)||logo.length>700000))return res.status(400).json({error:'Logo must be PNG, JPG or WebP and under 500 KB'});
 const d=await db.query("SELECT id FROM developers WHERE owner_user_id=$1",[String(u.id)]);if(!d.rows[0])return res.status(403).json({error:'Developer account required'});
 const r=await db.query("UPDATE developer_apps SET app_name=$1,package_name=NULLIF($2,''),platform=$3,status=$4,test_mode=$5,app_logo_data=CASE WHEN $6='__RESET__' THEN NULL WHEN $6='' THEN app_logo_data ELSE $6 END WHERE id=$7 AND developer_id=$8 RETURNING id,app_name,package_name,platform,status,test_mode,app_logo_data",[name,pkg,platform,status,test,logo||'',id,d.rows[0].id]);
 if(!r.rows[0])return res.status(404).json({error:'App not found'});
 res.json({ok:true,app:r.rows[0]});
}