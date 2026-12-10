// Podgląd mobilny (#24): jeden samodzielny plik HTML do odczytu projektu na telefonie bez sieci i bez instalacji.
// Zawiera dane do odczytu (patchlista, karty kabli, urządzenia z lokalizacją, schemat jako SVG) i skaner etykiet QR (#18).
// Tylko odczyt: plik projektu nie jest modyfikowany, a podgląd nie zapisuje niczego poza pamięcią przeglądarki.
import type { Project, Id } from './types.ts';
import { diagramDrawList, gridLayout, type DiagramView, type Prim } from './render/drawlist.ts';
import { VIEW_ID } from './layout.ts';
import { patchList } from './reports.ts';
import { locationLabel } from './location.ts';
import { cableQrText, QR_PREFIX } from './qr.ts';
import { WORK_STATUS, type WorkFields } from './assembly.ts';
import { validate } from './validation.ts';

export const MOBILE_FORMAT = 'stagewire-mobile/1';

export interface MobileCable { id: Id; number: string; type: string; lengthM?: number; from: string; fromLoc: string; to: string; toLoc: string; signal: string; status: string; crew: string; issues: string[]; qr: string }
export interface MobileDevice { id: Id; name: string; model: string; loc: string; mount: string; status: string; crew: string; cables: Id[] }
export interface MobileData { format: typeof MOBILE_FORMAT; projectId: string; projectName: string; exportedAt: string; formatVersion: string; cables: MobileCable[]; devices: MobileDevice[]; svg: string }

/** Widok schematu z projektu (`views.viw_main`), brakujące bloki z siatki. */
export function viewOf(p: Project): DiagramView {
  const grid = gridLayout(p), nodes: DiagramView['nodes'] = {};
  for (const n of Object.values<any>(p.views?.[VIEW_ID]?.nodes ?? {})) if (n?.instanceId && p.equipment[n.instanceId]) nodes[n.instanceId] = { x: n.x, y: n.y };
  for (const id of Object.keys(p.equipment)) nodes[id] ??= grid.nodes[id];
  return { nodes };
}

const escX = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const r1 = (n: number) => Math.round(n * 10) / 10;
/** Schemat jako SVG (współrzędne jak na ekranie edytora; prostokąty podane środkiem). Bloki mają `data-id` do podświetlenia. */
export function diagramSvg(p: Project, view: DiagramView): string {
  const prims: Prim[] = diagramDrawList(p, view).prims;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const ext = (x: number, y: number) => { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); };
  for (const pr of prims) {
    if (pr.t === 'rect') { ext(pr.x - pr.w / 2, pr.y - pr.h / 2); ext(pr.x + pr.w / 2, pr.y + pr.h / 2); }
    else if (pr.t === 'line') for (let i = 0; i < pr.pts.length; i += 2) ext(pr.pts[i], pr.pts[i + 1]);
    else ext(pr.x, pr.y);
  }
  if (!isFinite(x0)) { x0 = y0 = 0; x1 = y1 = 100; }
  const pad = 40, out = [`<svg xmlns="http://www.w3.org/2000/svg" viewBox="${r1(x0 - pad)} ${r1(y0 - pad)} ${r1(x1 - x0 + 2 * pad)} ${r1(y1 - y0 + 2 * pad)}" style="background:#0E0E0E">`];
  for (const pr of prims) {
    if (pr.t === 'rect') out.push(`<rect data-id="${escX(pr.id)}" x="${r1(pr.x - pr.w / 2)}" y="${r1(pr.y - pr.h / 2)}" width="${r1(pr.w)}" height="${r1(pr.h)}" rx="${pr.round ? r1(Math.min(pr.w, pr.h) / 2) : 0}" fill="${pr.fill}" stroke="${pr.stroke}" stroke-width="${pr.lw}"${pr.dash ? ` stroke-dasharray="${pr.dash.join(' ')}"` : ''}/>`);
    else if (pr.t === 'line') out.push(`<polyline data-id="${escX(pr.id)}" points="${pr.pts.map(r1).join(' ')}" fill="none" stroke="${pr.stroke}" stroke-width="${pr.lw}"/>`);
    else if (pr.t === 'text') out.push(`<text x="${r1(pr.x)}" y="${r1(pr.y)}" font-size="${pr.size}" fill="${pr.color}" font-family="Roboto,Arial,sans-serif">${escX(pr.s)}</text>`);
    else out.push(`<circle cx="${r1(pr.x)}" cy="${r1(pr.y)}" r="${pr.r}" fill="${pr.fill}"/>`);
  }
  out.push('</svg>');
  return out.join('');
}

/** Dane podglądu: tylko to, co potrzebne ekipie na miejscu (bez definicji, ścieżek i ustawień). */
export function mobileData(p: Project, o: { view?: DiagramView; now?: string } = {}): MobileData {
  const reg = (k: string) => (p.registries[k]?.name as string | undefined) ?? k;
  const issues = new Map<string, string[]>(); for (const i of validate(p)) { const a = issues.get(i.subject) ?? []; a.push(`${i.ruleId}: ${i.message}`); issues.set(i.subject, a); }
  const cables: MobileCable[] = [], byDev = new Map<Id, Id[]>();
  for (const r of patchList(p)) {
    if (!r.cableId || !r.connectionId) continue;
    const c = p.connections[r.connectionId], cab = p.cables[r.cableId] as WorkFields & { lengthMm?: number };
    cables.push({ id: r.cableId, number: r.number, type: r.cableType ? reg(r.cableType) : '', lengthM: r.lengthMm !== undefined ? r.lengthMm / 1000 : undefined, from: `${r.fromDevice} · ${r.fromPort}`, fromLoc: locationLabel(p, c.from.instanceId) ?? '', to: `${r.toDevice} · ${r.toPort}`, toLoc: locationLabel(p, c.to.instanceId) ?? '', signal: reg(r.signal), status: cab.workStatus ? WORK_STATUS[cab.workStatus] : '', crew: cab.crew ?? '', issues: [...(issues.get(r.cableId) ?? []), ...(issues.get(r.connectionId) ?? [])], qr: cableQrText(p.id, r.cableId) });
    for (const e of [c.from.instanceId, c.to.instanceId]) { const a = byDev.get(e) ?? []; a.push(r.cableId); byDev.set(e, a); }
  }
  const devices: MobileDevice[] = Object.entries(p.equipment).map(([id, e]) => {
    const r = p.definitions[e.definitionId]?.revisions[String(e.definitionRevision)], mt = e.mount;
    return { id, name: e.name, model: r ? `${r.manufacturer} ${r.model}` : '', loc: locationLabel(p, id) ?? '', mount: mt ? `${(p.racks?.[mt.rackId] as { name?: string } | undefined)?.name ?? mt.rackId} U${mt.uStart} ${mt.face === 'rear' ? 'tył' : 'przód'}` : '', status: e.workStatus ? WORK_STATUS[e.workStatus] : '', crew: e.crew ?? '', cables: byDev.get(id) ?? [] };
  }).sort((a, b) => a.name.localeCompare(b.name, 'pl'));
  return { format: MOBILE_FORMAT, projectId: p.id, projectName: p.name ?? 'Projekt', exportedAt: o.now ?? new Date().toISOString().slice(0, 16).replace('T', ' '), formatVersion: p.formatVersion, cables, devices, svg: diagramSvg(p, o.view ?? viewOf(p)) };
}

/** JSON wstawiony w <script type="application/json"> nie może zamknąć znacznika ani zawierać separatorów linii JS. */
const safeJson = (v: unknown) => JSON.stringify(v).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');

/**
 * Samodzielny plik HTML podglądu. `jsqr` = źródło biblioteki jsQR (dekodowanie zdjęcia etykiety, gdy przeglądarka nie ma BarcodeDetector,
 * np. iOS Safari); bez niego skaner działa tylko z BarcodeDetector albo przez wpisanie numeru kabla.
 */
export function mobileViewerHtml(p: Project, o: { view?: DiagramView; now?: string; jsqr?: string } = {}): string {
  const d = mobileData(p, o);
  return `<!doctype html><html lang="pl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="color-scheme" content="dark"><title>${escX(d.projectName)} — podgląd StageWire</title>
<style>${CSS}</style></head><body>
<header><b id="h-name"></b><span id="h-meta"></span></header>
<nav><button data-tab="cables" class="on">Kable</button><button data-tab="devices">Urządzenia</button><button data-tab="diagram">Schemat</button><button id="scan">Skanuj QR</button></nav>
<main><section id="cables"><input id="q" type="search" placeholder="Szukaj: numer, urządzenie, sala…" autocomplete="off"><div id="clist"></div></section>
<section id="devices" hidden><input id="qd" type="search" placeholder="Szukaj urządzenia…" autocomplete="off"><div id="dlist"></div></section>
<section id="diagram" hidden><div id="svgwrap"></div></section>
<section id="card" hidden></section></main>
<div id="scanner" hidden><video id="cam" playsinline muted></video><div id="scanmsg">Skieruj aparat na kod QR etykiety</div>
<div class="row"><label class="btn">Zdjęcie etykiety<input id="photo" type="file" accept="image/*" capture="environment" hidden></label><button id="scanclose">Zamknij</button></div></div>
<script type="application/json" id="data">${safeJson(d)}</script>
${o.jsqr ? `<script>/* jsQR 1.4.0 (github.com/cozmo/jsQR), licencja Apache-2.0 */\n${o.jsqr.replace(/<\/script/gi, '<\\/script')}</script>` : ''}
<script>const QR_PREFIX=${JSON.stringify(QR_PREFIX)};${VIEWER_JS}</script></body></html>`;
}

const CSS = `*{box-sizing:border-box}body{margin:0;font:15px/1.4 Roboto,system-ui,sans-serif;background:#0E0E0E;color:#EDEDED}
header{padding:10px 12px 6px;padding-top:max(10px,env(safe-area-inset-top))}header span{display:block;color:#9A9A9A;font-size:12px}
nav{display:flex;gap:4px;padding:0 8px 8px;position:sticky;top:0;background:#0E0E0E;z-index:2}nav button{flex:1;min-height:44px;border:1px solid #2A2A2A;background:#1A1A1A;color:#EDEDED;border-radius:8px;font-size:14px}
nav button.on{border-color:#00C853;color:#00C853}#scan{background:#00C853;color:#000;border-color:#00C853;font-weight:600}
main{padding:0 8px 24px}input[type=search]{width:100%;min-height:44px;border-radius:8px;border:1px solid #2A2A2A;background:#151515;color:#fff;padding:0 12px;font-size:16px;margin-bottom:8px}
.it{display:block;width:100%;text-align:left;background:#161616;border:1px solid #242424;border-radius:8px;padding:10px 12px;margin:0 0 6px;color:inherit;font:inherit}
.it b{font-size:16px}.it small{display:block;color:#9A9A9A}.warn{color:#FFB300}.err{color:#FF5252}
#card .k{color:#9A9A9A;font-size:12px;margin-top:10px}#card .v{font-size:17px}#card h2{margin:6px 0}#card .back{min-height:44px;margin:6px 0}
.btn,#card .back,#scanclose{display:inline-flex;align-items:center;justify-content:center;min-height:44px;padding:0 14px;border-radius:8px;border:1px solid #2A2A2A;background:#1A1A1A;color:#EDEDED;font-size:15px}
#svgwrap{overflow:auto;border:1px solid #242424;border-radius:8px;height:70vh;touch-action:pan-x pan-y pinch-zoom}#svgwrap svg{width:1600px;height:auto;max-width:none}
#scanner{position:fixed;inset:0;background:#000;z-index:5;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:12px;padding:16px}#scanner[hidden]{display:none}
#cam{width:100%;max-height:60vh;background:#111;border-radius:8px}#scanmsg{text-align:center}.row{display:flex;gap:8px}
.notice{background:#3A2A00;border:1px solid #FFB300;border-radius:8px;padding:10px;margin:8px 0}`;

// Kod podglądu (bez zależności). Dane z <script id="data">; trasa w adresie: #cable=<id>, #device=<id>.
const VIEWER_JS = `
const D=JSON.parse(document.getElementById('data').textContent);
const $=(s)=>document.querySelector(s),esc=(s)=>String(s??'').replace(/[&<>"]/g,(c)=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const cab=new Map(D.cables.map((c)=>[c.id,c])),dev=new Map(D.devices.map((d)=>[d.id,d]));
$('#h-name').textContent=D.projectName;$('#h-meta').textContent='Tylko odczyt · stan z '+D.exportedAt+' · kable: '+D.cables.length+', urządzenia: '+D.devices.length;
let tab='cables';
function show(t){tab=t;for(const s of ['cables','devices','diagram','card'])$('#'+s).hidden=s!==t;for(const b of document.querySelectorAll('nav [data-tab]'))b.classList.toggle('on',b.dataset.tab===t);}
const cItem=(c)=>'<button class="it" data-c="'+esc(c.id)+'"><b>'+esc(c.number||'(bez numeru)')+'</b> '+esc(c.type)+(c.lengthM!==undefined?' · '+esc(String(c.lengthM).replace('.',','))+' m':'')+(c.issues.length?' <span class="warn">⚠</span>':'')+'<small>'+esc(c.from)+' → '+esc(c.to)+'</small>'+(c.status?'<small>'+esc(c.status)+(c.crew?' · '+esc(c.crew):'')+'</small>':'')+'</button>';
const dItem=(d)=>'<button class="it" data-d="'+esc(d.id)+'"><b>'+esc(d.name)+'</b><small>'+esc(d.model)+(d.loc?' · '+esc(d.loc):'')+'</small></button>';
const match=(q,...xs)=>!q||xs.some((x)=>String(x??'').toLowerCase().includes(q));
function listC(){const q=$('#q').value.trim().toLowerCase();const xs=D.cables.filter((c)=>match(q,c.number,c.from,c.to,c.fromLoc,c.toLoc,c.type,c.signal,c.crew));$('#clist').innerHTML=xs.map(cItem).join('')||'<p>Brak kabli</p>';}
function listD(){const q=$('#qd').value.trim().toLowerCase();const xs=D.devices.filter((d)=>match(q,d.name,d.model,d.loc,d.mount));$('#dlist').innerHTML=xs.map(dItem).join('')||'<p>Brak urządzeń</p>';}
const kv=(k,v)=>v?'<div class="k">'+k+'</div><div class="v">'+esc(v)+'</div>':'';
function openCable(id,from){const c=cab.get(id);if(!c){notFound('Nie ma kabla o tym kodzie w tym projekcie.');return;}
 $('#card').innerHTML='<button class="back">← Wróć</button><h2>Kabel '+esc(c.number||'(bez numeru)')+'</h2>'+kv('Typ',c.type)+kv('Długość',c.lengthM!==undefined?String(c.lengthM).replace('.',',')+' m':'nieznana')+kv('Sygnał',c.signal)+kv('Koniec A',c.from)+kv('Lokalizacja A',c.fromLoc)+kv('Koniec B',c.to)+kv('Lokalizacja B',c.toLoc)+kv('Status',c.status||'bez statusu')+kv('Ekipa',c.crew)+(c.issues.length?'<div class="k">Uwagi walidacji</div>'+c.issues.map((i)=>'<div class="warn">'+esc(i)+'</div>').join(''):'');
 $('#card').dataset.cable=id;$('#card .back').onclick=()=>{history.back();};show('card');if(from!=='hash')location.hash='cable='+encodeURIComponent(id);}
function openDevice(id){const d=dev.get(id);if(!d)return;$('#card').innerHTML='<button class="back">← Wróć</button><h2>'+esc(d.name)+'</h2>'+kv('Model',d.model)+kv('Lokalizacja',d.loc)+kv('Montaż',d.mount)+kv('Status',d.status||'bez statusu')+kv('Ekipa',d.crew)+'<div class="k">Kable ('+d.cables.length+')</div>'+d.cables.map((x)=>cab.get(x)).filter(Boolean).map(cItem).join('');
 $('#card').dataset.cable='';$('#card .back').onclick=()=>{history.back();};show('card');location.hash='device='+encodeURIComponent(id);}
function notFound(msg){$('#card').innerHTML='<button class="back">← Wróć</button><div class="notice">'+esc(msg)+'</div>';$('#card').dataset.cable='';$('#card .back').onclick=()=>show('cables');show('card');}
/** Treść kodu QR → karta kabla albo jasny komunikat. */
function handleCode(text){const t=String(text||'').trim();window.__lastScan=t;
 if(!t.startsWith(QR_PREFIX)){const n=D.cables.find((c)=>c.number&&c.number.toLowerCase()===t.toLowerCase());if(n){openCable(n.id);return 'ok';}notFound('To nie jest kod etykiety StageWire: '+t);return 'foreign';}
 const rest=t.slice(QR_PREFIX.length),i=rest.indexOf('/'),pid=rest.slice(0,i),cid=rest.slice(i+1);
 if(pid!==D.projectId){notFound('Kod pochodzi z innego projektu ('+pid+'). Ten podgląd to „'+D.projectName+'”.');return 'other-project';}
 if(!cab.has(cid)){notFound('W tym projekcie nie ma kabla z tego kodu (mógł zostać usunięty po wydruku etykiety).');return 'missing';}
 openCable(cid);return 'ok';}
window.__handleCode=handleCode;
document.addEventListener('click',(e)=>{const b=e.target.closest('[data-c],[data-d],nav [data-tab]');if(!b)return;if(b.dataset.c)openCable(b.dataset.c);else if(b.dataset.d)openDevice(b.dataset.d);else{show(b.dataset.tab);if(location.hash)history.replaceState(null,'',location.pathname+location.search);}});
$('#q').addEventListener('input',listC);$('#qd').addEventListener('input',listD);
$('#svgwrap').innerHTML=D.svg;
function route(){const h=decodeURIComponent(location.hash.slice(1));if(h.startsWith('cable='))openCable(h.slice(6),'hash');else if(h.startsWith('device='))openDevice(h.slice(7));else if(tab==='card')show('cables');}
window.addEventListener('hashchange',route);
// skaner: BarcodeDetector (Chrome Android) na żywym obrazie; zdjęcie etykiety dekodowane BarcodeDetector albo jsQR (iOS Safari)
let stream=null,timer=0;
async function decodeImage(src){if('BarcodeDetector'in window){try{const r=await new BarcodeDetector({formats:['qr_code']}).detect(src);if(r[0])return r[0].rawValue;}catch(e){}}
 if(window.jsQR){const w=src.videoWidth||src.naturalWidth||src.width,h=src.videoHeight||src.naturalHeight||src.height;if(!w||!h)return null;const k=Math.min(1,1200/Math.max(w,h)),cv=document.createElement('canvas');cv.width=Math.round(w*k);cv.height=Math.round(h*k);const g=cv.getContext('2d');g.drawImage(src,0,0,cv.width,cv.height);const im=g.getImageData(0,0,cv.width,cv.height);const r=jsQR(im.data,im.width,im.height);return r?r.data:null;}return null;}
function stopScan(){clearInterval(timer);if(stream)for(const t of stream.getTracks())t.stop();stream=null;$('#scanner').hidden=true;}
$('#scan').onclick=async()=>{$('#scanner').hidden=false;$('#scanmsg').textContent='Skieruj aparat na kod QR etykiety';
 try{stream=await navigator.mediaDevices.getUserMedia({video:{facingMode:'environment'}});const v=$('#cam');v.srcObject=stream;await v.play();
  timer=setInterval(async()=>{const t=await decodeImage(v);if(t){stopScan();handleCode(t);}},400);}
 catch(e){$('#scanmsg').textContent='Aparat niedostępny w tym widoku. Zrób zdjęcie etykiety przyciskiem poniżej.';}};
$('#scanclose').onclick=stopScan;
$('#photo').onchange=async()=>{const f=$('#photo').files[0];if(!f)return;const img=new Image();img.onload=async()=>{const t=await decodeImage(img);URL.revokeObjectURL(img.src);if(t){stopScan();handleCode(t);}else $('#scanmsg').textContent='Nie rozpoznano kodu na zdjęciu. Spróbuj z bliska, przy dobrym świetle.';};img.src=URL.createObjectURL(f);};
listC();listD();route();
`;
