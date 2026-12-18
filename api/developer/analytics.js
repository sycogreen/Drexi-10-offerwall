import {db} from 'hatchable';
export const access='user'; export const methods=['GET'];
export default async function(req,res){
 const uid=String(req.user.id),range=String(req.query.range||'30d').toLowerCase();
 const days=range==='today'?1:range==='yesterday'?2:range==='7d'?7:range==='30d'?30:range==='month'?31:3650;
 const {rows:devs}=await db.query("SELECT id FROM developers WHERE owner_user_id=$1 AND status='active'",[uid]);
 if(!devs[0])return res.json({registered:false});
 const id=devs[0].id;
 const {rows:totals}=await db.query("SELECT count(*)::int clicks,count(*) FILTER (WHERE status='converted')::int converted FROM offer_clicks WHERE app_id IN (SELECT id FROM developer_apps WHERE developer_id=$1) AND clicked_at>=CASE WHEN $2=1 THEN date_trunc('day',now()) WHEN $2=2 THEN date_trunc('day',now())-interval '1 day' ELSE now()-($2||' days')::interval END AND ($2<>2 OR clicked_at<date_trunc('day',now()))",[id,days]);
 const {rows:balance}=await db.query("SELECT COALESCE(sum(CASE WHEN entry_type='developer_credit' THEN amount_inr WHEN entry_type='chargeback_debit' THEN -amount_inr ELSE 0 END),0) balance_inr FROM ledger_entries WHERE app_id IN (SELECT id FROM developer_apps WHERE developer_id=$1)",[id]);
 const {rows:daily}=await db.query("SELECT date_trunc('day',cl.clicked_at)::date AS day_date,count(DISTINCT cl.id)::int clicks,count(DISTINCT cv.id)::int conversions,COALESCE(sum(cv.developer_payout_inr) FILTER (WHERE cv.status='approved'),0) earnings_inr FROM offer_clicks cl LEFT JOIN conversions cv ON cv.click_id=cl.click_id WHERE cl.app_id IN (SELECT id FROM developer_apps WHERE developer_id=$1) AND cl.clicked_at>=now()-interval '30 days' GROUP BY 1 ORDER BY 1",[id]);
 const {rows:apps}=await db.query("SELECT a.id,a.app_name,count(DISTINCT cl.id)::int clicks,count(DISTINCT cv.id)::int conversions,COALESCE(sum(cv.developer_payout_inr) FILTER (WHERE cv.status='approved'),0) earnings_inr,COALESCE(sum(cv.reward_coins) FILTER (WHERE cv.status='approved'),0)::bigint coins FROM developer_apps a LEFT JOIN offer_clicks cl ON cl.app_id=a.id LEFT JOIN conversions cv ON cv.app_id=a.id AND cv.click_id=cl.click_id WHERE a.developer_id=$1 GROUP BY a.id ORDER BY a.id",[id]);
 const {rows:clickLogs}=await db.query("SELECT cl.click_id,o.title,a.app_name,cl.status,cl.clicked_at FROM offer_clicks cl JOIN developer_apps a ON a.id=cl.app_id JOIN offers o ON o.id=cl.offer_id WHERE a.developer_id=$1 ORDER BY cl.clicked_at DESC LIMIT 100",[id]);
 res.json({registered:true,range,totals:totals[0],balance:balance[0],daily,apps,clickLogs,geography:{available:false,reason:'Country and device attributes are not collected in this privacy-minimal click schema.'}});
}