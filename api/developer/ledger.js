import {db} from 'hatchable';
export const access='user'; export const methods=['GET'];
export default async function(req,res){
 const uid=String(req.user.id);
 const d=await db.query("SELECT id FROM developers WHERE owner_user_id=$1 AND status='active'",[uid]);
 if(!d.rows[0])return res.status(403).json({error:'Developer account required'});
 const {rows}=await db.query("SELECT id,idempotency_key,entry_type,amount_inr,reward_coins,created_at FROM ledger_entries WHERE app_id IN (SELECT id FROM developer_apps WHERE developer_id=$1) ORDER BY created_at DESC LIMIT 250",[d.rows[0].id]);
 res.json({entries:rows});
}