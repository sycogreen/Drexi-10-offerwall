import { db } from 'hatchable';
export const access='public';
export const methods=['POST'];

export default async function(req,res){
  const body=req.body||{};
  const clickId=String(body.click_id||'').slice(0,180);
  const event=String(body.event||'conversion');
  const supplied=String(req.headers['x-offer-secret']||body.secret||'');
  if(!clickId||!supplied) return res.status(400).json({error:'click_id and partner secret required'});
  const found=await db.query(`SELECT o.partner_secret FROM offer_clicks cl JOIN offers o ON o.id=cl.offer_id WHERE cl.click_id=$1`,[clickId]);
  if(!found.rows[0]) return res.status(404).json({error:'Unknown click'});
  const expected=String(found.rows[0].partner_secret||'');
  const a=new TextEncoder().encode(supplied), b=new TextEncoder().encode(expected);
  let diff=a.length^b.length; for(let i=0;i<Math.max(a.length,b.length);i++) diff|=(a[i]||0)^(b[i]||0);
  if(!expected||diff!==0){
    await db.query(`INSERT INTO postback_logs(provider,click_id,event_type,accepted,http_status,detail) VALUES('partner',$1,$2,false,401,'invalid partner secret')`,[clickId,event]);
    return res.status(401).json({error:'Invalid partner secret'});
  }
  if(event==='conversion'){
    const r=await db.query('SELECT drexi_apply_conversion($1) AS result',[clickId]);
    const result=r.rows[0].result;
    if(!result.ok) return res.status(409).json({error:result.code,ok:false});
    return res.json(result);
  }
  if(event==='reversal'||event==='chargeback'){
    const r=await db.query('SELECT drexi_reverse_conversion($1) AS result',[clickId]);
    const result=r.rows[0].result;
    if(!result.ok) return res.status(404).json({error:result.code,ok:false});
    return res.json(result);
  }
  return res.status(400).json({error:'Unsupported event'});
}