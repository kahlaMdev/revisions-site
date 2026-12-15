/* Journal d'activité du site de révisions.
   Les événements sont gardés sur l'appareil, puis envoyés au Google Sheet du parent
   (adresse et secret chiffrés dans auth/journal.json, lisibles seulement après connexion).
   Sans connexion ou sans journal configuré, rien n'est envoyé. */
(function(){
if(window.revLog) return;
const me = document.currentScript;
const ROOT = me && me.src ? me.src.replace(/assets\/log\.js(\?.*)?$/, "") : new URL("./", location.href).href;
const SK = "rev-auth", QK = "rev-logq", CK = "rev-logcfg", MAXQ = 3000;
const b64d = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
const read = (k, d) => { try{ const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; }catch(_){ return d; } };
const write = (k, v) => { try{ localStorage.setItem(k, JSON.stringify(v)); }catch(_){} };
const session = () => read(SK, null);
function page(){
  try{ const base = new URL(ROOT).pathname; const p = location.pathname; return (p.startsWith(base) ? p.slice(base.length) : p) || "index.html"; }
  catch(_){ return location.pathname; }
}
window.revLog = function(type, data){
  const s = session(); if(!s || !s.u) return;
  const c = read(CK, null); if(c && c.off && c.exp > Date.now()) return; // pas de journal configuré
  const q = read(QK, []);
  q.push({ts:new Date().toISOString(), u:s.u, e:type, p:page(), ti:document.title, d:data || {}});
  write(QK, q.slice(-MAXQ));
  schedule(type === "sortie" ? 0 : 3000);
};
let timer = null, busy = false;
function schedule(ms){ clearTimeout(timer); timer = setTimeout(flush, ms); }
const aes = raw => crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["decrypt"]);
async function config(){
  const s = session(); if(!s || !s.id || !s.k) return null;
  const c = read(CK, null);
  if(c && c.id === s.id && c.exp > Date.now()) return c.off ? null : c;
  try{
    const [U, J] = await Promise.all([
      fetch(ROOT + "auth/users.json?t=" + Date.now(), {cache:"no-store"}).then(r => r.json()),
      fetch(ROOT + "auth/journal.json?t=" + Date.now(), {cache:"no-store"}).then(r => r.ok ? r.json() : null)
    ]);
    if(!J){ write(CK, {id:s.id, off:1, exp:Date.now() + 3600e3}); return null; }
    const e = U.users[s.id]; if(!e) return null;
    const K = new Uint8Array(await crypto.subtle.decrypt({name:"AES-GCM", iv:b64d(e.i)}, await aes(b64d(s.k)), b64d(e.w)));
    const j = JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({name:"AES-GCM", iv:b64d(J.i)}, await aes(K), b64d(J.c))));
    const n = {id:s.id, url:j.url, secret:j.secret, exp:Date.now() + 6 * 3600e3};
    write(CK, n); return n;
  }catch(_){ return null; }
}
async function flush(){
  if(busy) return;
  const q = read(QK, []); if(!q.length) return;
  busy = true;
  try{
    const c = await config(); if(!c) return;
    const batch = q.slice(0, 150), body = JSON.stringify({s:c.secret, ev:batch});
    await fetch(c.url, {method:"POST", mode:"no-cors", body, keepalive: body.length < 60000});
    write(QK, read(QK, []).slice(batch.length));
    if(read(QK, []).length) schedule(500);
  }catch(_){ schedule(60000); }
  finally{ busy = false; }
}
// À la fermeture de la page : envoi immédiat avec la configuration déjà connue.
function beacon(){
  const c = read(CK, null), q = read(QK, []);
  if(!c || c.off || !q.length || !navigator.sendBeacon) return;
  const batch = q.slice(0, 150);
  if(navigator.sendBeacon(c.url, new Blob([JSON.stringify({s:c.secret, ev:batch})], {type:"text/plain"}))) write(QK, read(QK, []).slice(batch.length));
}
// Pages consultées et temps passé (seulement quand la page est visible).
let shown = document.visibilityState === "visible" ? Date.now() : 0, spent = 0, left = false;
document.addEventListener("visibilitychange", () => {
  if(document.visibilityState === "visible"){ shown = Date.now(); left = false; }
  else{ if(shown){ spent += Date.now() - shown; shown = 0; } if(!left && spent > 1000){ revLog("sortie", {sec:Math.round(spent / 1000)}); spent = 0; } left = true; beacon(); }
});
window.addEventListener("pagehide", () => {
  if(shown){ spent += Date.now() - shown; shown = 0; }
  if(spent > 1000){ revLog("sortie", {sec:Math.round(spent / 1000)}); spent = 0; }
  beacon();
});
if(session()) revLog("page", {});
schedule(1500);
})();
