import {db} from 'hatchable';
export const access='admin'; export const methods=['POST'];
export default async function(req,res){
 const id=Number(req.body.id),status=String(req.body.status||'');if(!Number.isInteger(id)||!['active','paused'].includes(status))return res.status(400).json({error:'Invalid campaign status'});
 const r=await db.query("UPDATE campaigns SET status=$1 WHERE id=$2 RETURNING id,status",[status,id]);if(!r.rowCount)return res.status(404).json({error:'Campaign not found'});res.json({ok:true,campaign:r.rows[0]});
}