import {db} from 'hatchable';
export const access='scheduler';
export const methods=['POST'];
export default async function(req,res){
  await db.query("UPDATE developer_webhook_outbox SET status='retry',next_attempt_at=now() WHERE status='processing' AND created_at<now()-interval '10 minutes'");
  const rows=await db.query(`WITH due AS (
    SELECT id FROM developer_webhook_outbox
    WHERE status IN ('pending','retry') AND next_attempt_at<=now()
    ORDER BY id LIMIT 20 FOR UPDATE SKIP LOCKED
  )
  UPDATE developer_webhook_outbox w SET status='processing'
  FROM due JOIN developer_apps a ON a.id=(SELECT app_id FROM developer_webhook_outbox WHERE id=due.id)
  WHERE w.id=due.id
  RETURNING w.id,w.event_key,w.endpoint,w.payload,w.attempts,a.postback_secret`);
  let delivered=0,failed=0;
  for(const row of rows.rows){
    try{
      const url=new URL(row.endpoint);
      if(url.protocol!=='https:') throw new Error('HTTPS callback required');
      const body=JSON.stringify(row.payload);
      const key=await crypto.subtle.importKey('raw',new TextEncoder().encode(String(row.postback_secret||'')),{name:'HMAC',hash:'SHA-256'},false,['sign']);
      const sig=await crypto.subtle.sign('HMAC',key,new TextEncoder().encode(body));
      const hex=Array.from(new Uint8Array(sig)).map(x=>x.toString(16).padStart(2,'0')).join('');
      const response=await fetch(url.toString(),{method:'POST',headers:{'content-type':'application/json','x-drexi-event-id':row.event_key,'x-drexi-signature':'sha256='+hex},body,signal:AbortSignal.timeout(7000)});
      if(!response.ok) throw new Error('Callback HTTP '+response.status);
      await db.query(`UPDATE developer_webhook_outbox SET status='delivered',delivered_at=now(),attempts=attempts+1,last_error=NULL WHERE id=$1 AND status IN ('pending','retry')`,[row.id]);
      delivered++;
    }catch(e){
      const attempts=Number(row.attempts)+1;
      await db.query(`UPDATE developer_webhook_outbox SET status=CASE WHEN $2>=8 THEN 'failed' ELSE 'retry' END,attempts=$2,next_attempt_at=now()+make_interval(mins=>LEAST(60,power(2,LEAST($2,6))::int)),last_error=$3 WHERE id=$1`,[row.id,attempts,String(e.message).slice(0,300)]);
      failed++;
    }
  }
  res.json({processed:rows.rows.length,delivered,failed});
}