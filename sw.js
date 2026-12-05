const C="deeptime-v5";
const A=["./", "./index.html", "./manifest.json", "./icon-192.png", "./icon-512.png", "./icon-maskable-512.png"];
self.addEventListener("install",e=>{e.waitUntil(caches.open(C).then(c=>Promise.allSettled(A.map(u=>c.add(new Request(u,{cache:"reload"}))))));self.skipWaiting()});
self.addEventListener("activate",e=>{e.waitUntil(caches.keys().then(k=>Promise.all(k.filter(x=>x.indexOf("deeptime-")===0&&x!==C).map(x=>caches.delete(x)))).then(()=>self.clients.claim()))});
// Open instantly from the phone, then quietly look for a newer copy in the background.
self.addEventListener("fetch",e=>{
const r=e.request;if(r.method!=="GET")return;
const u=new URL(r.url);if(u.origin!==location.origin)return;
const base=new URL("./",location).pathname;if(u.pathname.indexOf(base)!==0)return;
e.respondWith((async()=>{
const hit=await caches.match(r,{ignoreSearch:true});
const net=fetch(u.href,{cache:"no-cache"}).then(res=>{if(res&&res.ok){const cp=res.clone();caches.open(C).then(c=>c.put(r,cp)).catch(()=>{})}return res}).catch(()=>null);
if(hit){e.waitUntil(net);return hit}
const res=await net;
return res||(await caches.match("./index.html"))||Response.error()
})())});
