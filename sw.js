const C="deeptime-v7";
const A=["./", "./index.html", "./manifest.json", "./icon-192.png", "./icon-512.png", "./icon-maskable-512.png"];
self.addEventListener("install",e=>{e.waitUntil(caches.open(C).then(c=>Promise.allSettled(A.map(u=>c.add(new Request(u,{cache:"reload"}))))));self.skipWaiting()});
self.addEventListener("activate",e=>{e.waitUntil(caches.keys().then(k=>Promise.all(k.filter(x=>x.indexOf("deeptime-")===0&&x!==C).map(x=>caches.delete(x)))).then(()=>self.clients.claim()))});
// Pages: ask the internet first for up to 2 seconds (so updates always arrive), then use the saved copy.
// Everything else (pictures, icons): saved copy first, refreshed quietly in the background.
self.addEventListener("fetch",e=>{
const r=e.request;if(r.method!=="GET")return;
const u=new URL(r.url);if(u.origin!==location.origin)return;
const base=new URL("./",location).pathname;if(u.pathname.indexOf(base)!==0)return;
const nav=r.mode==="navigate";
const key=nav?u.origin+u.pathname:r.url;
e.respondWith((async()=>{
const netP=fetch(u.href,{cache:"no-cache"}).then(res=>{if(res&&res.ok){const cp=res.clone();caches.open(C).then(c=>c.put(key,cp)).catch(()=>{})}return res}).catch(()=>null);
if(nav){
const first=await Promise.race([netP,new Promise(ok=>setTimeout(()=>ok(null),2000))]);
if(first)return first;
const hit=(await caches.match(key))||(await caches.match(u.origin+base+"index.html"));
e.waitUntil(netP);
return hit||(await netP)||Response.error()
}
const hit=await caches.match(key);
if(hit){e.waitUntil(netP);return hit}
return (await netP)||Response.error()
})())});
