/* 偷閒桌遊間：離線功能。這個檔案只需上傳一次，更新遊戲時不用動它。
   有網路時一律抓最新的網頁，並留一份備用；沒網路或太慢時改用備用的那份。 */
const C='game-offline-v1',HOME=new URL('./',self.location).href;
const keep=async r=>{if(r.ok&&r.status===200&&/text\/html/.test(r.headers.get('Content-Type')||''))await(await caches.open(C)).put(HOME,r)};
const late=(p,ms)=>new Promise((ok,no)=>{const t=setTimeout(()=>no(Error('timeout')),ms);p.then(v=>{clearTimeout(t);ok(v)},e=>{clearTimeout(t);no(e)})});
self.addEventListener('install',e=>{self.skipWaiting();e.waitUntil(fetch(HOME,{cache:'no-cache'}).then(keep))});
self.addEventListener('activate',e=>e.waitUntil(caches.keys().then(k=>Promise.all(k.filter(x=>x.startsWith('game-offline-')&&x!==C).map(x=>caches.delete(x)))).then(()=>self.clients.claim())));
self.addEventListener('fetch',e=>{const q=e.request,u=new URL(q.url);if(q.method!=='GET')return;
  if(q.mode==='navigate'&&(u.origin+u.pathname===HOME||u.origin+u.pathname===HOME+'index.html')){
    const net=fetch(HOME,{cache:'no-cache'});e.waitUntil(net.then(r=>keep(r.clone())).catch(()=>{}));
    e.respondWith((async()=>{const old=await(await caches.open(C)).match(HOME);if(!old)return net;try{const r=await late(net,5000);return r.ok?r:old}catch{return old}})());return}
  /* 字型樣式載不到時不要卡住畫面 */
  if(u.hostname==='fonts.googleapis.com')e.respondWith(late(fetch(q),3000).catch(()=>new Response('',{headers:{'Content-Type':'text/css'}})));
});
