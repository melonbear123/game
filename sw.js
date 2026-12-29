/* 偷閒桌遊間：離線功能。這個檔案只需上傳一次，更新遊戲時不用動它。
   先抓最新的網頁，0.7 秒內沒整份抓完就先開手機裡存的那份，不會一直黑畫面；
   新的在背景抓好存起來，遊戲裡會跳「有新版本」。 */
const C='game-offline-v1',HOME=new URL('./',self.location).href;
const keep=async r=>{if(r.ok&&r.status===200&&/text\/html/.test(r.headers.get('Content-Type')||''))await(await caches.open(C)).put(HOME,r)};
const late=(p,ms)=>new Promise((ok,no)=>{const t=setTimeout(()=>no(Error('timeout')),ms);p.then(v=>{clearTimeout(t);ok(v)},e=>{clearTimeout(t);no(e)})});
self.addEventListener('install',e=>{self.skipWaiting();e.waitUntil(fetch(HOME,{cache:'no-cache'}).then(keep))});
self.addEventListener('activate',e=>e.waitUntil(caches.keys().then(k=>Promise.all(k.filter(x=>x.startsWith('game-offline-')&&x!==C).map(x=>caches.delete(x)))).then(()=>self.clients.claim())));
self.addEventListener('fetch',e=>{const q=e.request,u=new URL(q.url);if(q.method!=='GET')return;
  if(q.mode==='navigate'&&(u.origin+u.pathname===HOME||u.origin+u.pathname===HOME+'index.html')){
    const net=fetch(HOME,{cache:'no-cache'});e.waitUntil(net.then(r=>keep(r.clone())).catch(()=>{}));
    e.respondWith((async()=>{const old=await(await caches.open(C)).match(HOME);if(!old)return net;
      /* 要等整份內容到齊才算數：訊號弱時開頭很快就到，內容卻要十幾秒 */
      try{return await late(net.then(async r=>{if(!r.ok)throw 0;const b=await r.clone().blob();return new Response(b,{headers:{'Content-Type':'text/html;charset=utf-8'}})}),700)}catch{return old}})());return}
  /* 字型樣式載不到時不要卡住畫面 */
  if(u.hostname==='fonts.googleapis.com')e.respondWith(late(fetch(q),3000).catch(()=>new Response('',{headers:{'Content-Type':'text/css'}})));
});
