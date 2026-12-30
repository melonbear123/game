/* 偷閒桌遊間：離線功能與通知。離線開啟和手機通知都靠它。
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
/* 手機通知：收到就顯示；點了回到那一局 */
self.addEventListener('push',e=>{let m={};try{m=e.data.json()}catch{}
  e.waitUntil(self.registration.showNotification(m.t||'偷閒桌遊間',{body:m.b||'',icon:'icon.png',tag:m.k||'game',renotify:true,data:{c:/^[a-z0-9]{10}$/.test(m.c)?m.c:''}}))});
const ROOMDB='playyyy-3f10b-default-rtdb.asia-southeast1.firebasedatabase.app';
self.addEventListener('notificationclick',e=>{e.notification.close();const c=e.notification.data?.c,h=c?`r=${c}&d=${ROOMDB}`:'';
  e.waitUntil((async()=>{const L=(await self.clients.matchAll({type:'window',includeUncontrolled:true})).filter(w=>w.url.startsWith(HOME)),w=L.find(w=>w.focused)||L.find(w=>w.visibilityState==='visible')||L[0];
    if(w){if(h)w.postMessage({go:h});return w.focus().catch(()=>self.clients.openWindow(HOME+(h?'#'+h:'')))}
    return self.clients.openWindow(HOME+(h?'#'+h:''))})())});
