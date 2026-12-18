import {db} from 'hatchable';
export const access='admin'; export const methods=['GET'];
export default async function(req,res){
 const qa="NOT EXISTS (SELECT 1 FROM developer_apps qa WHERE qa.id=conversions.app_id AND qa.app_name='QA App')";
 const {rows:k}=await db.query("SELECT COALESCE(sum(advertiser_value_inr),0) gross_advertiser_inr,COALESCE(sum(platform_margin_inr),0) platform_margin_inr,COALESCE(sum(developer_payout_inr),0) developer_payouts_inr,count(*) conversions FROM conversions WHERE status='approved' AND "+qa);
 const {rows:f}=await db.query("SELECT count(*)::int fraud_blocks FROM fraud_events WHERE app_id IS NULL OR app_id NOT IN (SELECT id FROM developer_apps WHERE app_name='QA App')");
 const {rows:d}=await db.query("SELECT count(*)::int developers FROM developers WHERE email NOT LIKE 'qa-%@drexi.invalid'");
 const {rows:l}=await db.query("SELECT id,idempotency_key,entry_type,amount_inr,reward_coins,created_at FROM ledger_entries WHERE app_id NOT IN (SELECT id FROM developer_apps WHERE app_name='QA App') ORDER BY created_at DESC LIMIT 100");
 const {rows:p}=await db.query("SELECT id,provider,click_id,event_type,accepted,http_status,detail,created_at FROM postback_logs WHERE click_id IS NULL OR click_id NOT LIKE 'qa_%' ORDER BY created_at DESC LIMIT 100");
 const {rows:apps}=await db.query("SELECT d.id,d.name,d.email,d.status,count(a.id)::int app_count FROM developers d LEFT JOIN developer_apps a ON a.developer_id=d.id WHERE d.email NOT LIKE 'qa-%@drexi.invalid' GROUP BY d.id ORDER BY d.created_at DESC LIMIT 100");
 res.json({kpis:{...k[0],fraud_blocks:f[0].fraud_blocks,developers:d[0].developers},ledger:l,postbacks:p,developers:apps});
}