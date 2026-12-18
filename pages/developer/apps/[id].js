export const access='public';
export default async function(req,res){
 const id=String(req.params.id||'').replace(/[^0-9]/g,'');
 if(!id)return res.status(404).send('Not found');
 return res.send('<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><meta name="theme-color" content="#081119"><title>Drexi 10 · App Settings</title><link rel="stylesheet" href="/workspace.css"><link rel="stylesheet" href="/approved-light.css"><script src="/workspace.js" defer></script></head><body><div class="empty">Loading app settings…</div></body></html>');
}