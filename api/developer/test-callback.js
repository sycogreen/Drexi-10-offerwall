import {db} from 'hatchable';
export const access='user'; export const methods=['POST'];
export default async function(req,res){
 const uid=String(req.user.id),appId=Number(req.body.app_id);
 const {rows}=await db.query("SELECT a.id,a.app_name,a.postback_url,a.postback_secret FROM developer_apps a JOIN developers d ON d.id=a.developer_id WHERE a.id=$1 AND d.owner_user_id=$2",[appId,uid]);
 const app=rows[0];if(!app)return res.status(404).json({error:'App not found'});
 if(!app.postback_url||!app.postback_secret)return res.status(400).json({error:'Set a developer HTTPS postback URL and secret first'});
 const eventId='test_'+crypto.randomUUID(),payload={event:'test',status:'test',event_id:eventId,app_id:app.id,sent_at:new Date().toISOString()};
 try{
  const url=new URL(app.postback_url);if(url.protocol!=='https:')throw new Error('HTTPS callback required');
  const body=JSON.stringify(payload),key=await crypto.subtle.importKey('raw',new TextEncoder().encode(app.postback_secret),{name:'HMAC',hash:'SHA-256'},false,['sign']);
  const sig=await crypto.subtle.sign('HMAC',key,new TextEncoder().encode(body)),hex=Array.from(new Uint8Array(sig)).map(x=>x.toString(16).padStart(2,'0')).join('');
  const response=await fetch(url.toString(),{method:'POST',headers:{'content-type':'application/json','x-drexi-event-id':eventId,'x-drexi-signature':'sha256='+hex},body,signal:AbortSignal.timeout(8000)});
  const text=await response.text();
  await db.query("INSERT INTO postback_logs(provider,click_id,event_type,accepted,http_status,detail,payload) VALUES('developer',NULL,'test_callback',$1,$2,$3,$4::jsonb)",[response.ok,response.status,text.slice(0,300),JSON.stringify(payload)]);
  return res.status(response.ok?200:502).json({ok:response.ok,http_status:response.status,event_id:eventId,response:text.slice(0,300)});
 }catch(e){return res.status(502).json({error:'callback_delivery_failed',detail:String(e.message).slice(0,250)});}
}