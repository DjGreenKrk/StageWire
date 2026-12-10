import type { PackDevice } from '../src/pack.ts';
import { MY_PACK_ID } from '../src/deviceBuild.ts';
import { deviceKeyFor } from '../src/pack.ts';
import { PANEL_CONNECTORS, panelLayout, panelDevice, panelDxf, specFromDevice, connectorOf, type PanelSpec, type PanelLayout } from '../src/patchPanel.ts';
import { patchPanelPdf } from '../src/patchPanelPdf.ts';
import type { PdfFonts } from '../src/render/pdfExport.ts';

/** Kreator patch paneli: standard i wysokość, grupy złączy, podgląd płyty na żywo, kontrola kolizji, zapis do „Moje urządzenia”, rysunek PDF/DXF 1:1. */
export interface PanelCtx {
  library: { saveDevices(d: PackDevice[], onConflict?: () => 'replace' | 'keep-both' | 'skip'): Promise<{ added: string[]; replaced: string[]; skipped: string[] }>; myPack(): { devices: PackDevice[] } | undefined };
  say(m: string): void;
  addToProject?(entryKey: string, model: string): void;
  fonts(): Promise<PdfFonts>;
  /** Zapis pliku (okno zapisu w aplikacji); zwraca nazwę zapisanego pliku albo undefined po anulowaniu. */
  saveFile(bytes: Uint8Array, base: string, ext: 'pdf' | 'dxf'): Promise<string | undefined>;
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
const num = (s: string) => { const v = Number(s.trim().replace(',', '.')); return s.trim() && Number.isFinite(v) ? v : undefined; };

/** Podgląd płyty w SVG (mm → px w skali dopasowanej do szerokości okna). */
export function panelSvg(L: PanelLayout, wPx = 700): string {
  if (!(L.width > 0 && L.height > 0)) return '';
  const k = wPx / L.width, h = L.height * k, bad = new Set<number>();
  for (const e of L.errors) if (/Kolizja|nie mieszczą/.test(e)) L.slots.forEach((s) => { if (s.cx - s.geom.footW / 2 < L.usable.x0 || s.cx + s.geom.footW / 2 > L.usable.x1 || s.cy - s.geom.footH / 2 < L.usable.y0 || s.cy + s.geom.footH / 2 > L.usable.y1) bad.add(s.index); });
  for (let i = 1; i < L.slots.length; i++) { const a = L.slots[i - 1], b = L.slots[i]; if (a.cy === b.cy && b.cx - a.cx < (a.geom.footW + b.geom.footW) / 2) { bad.add(i - 1); bad.add(i); } }
  const parts = [`<rect x="0.5" y="0.5" width="${wPx - 1}" height="${h - 1}" rx="3" fill="#2a2a2a" stroke="#888"/>`];
  for (const m of L.mountHoles) parts.push(`<circle cx="${m.cx * k}" cy="${m.cy * k}" r="${(m.d / 2) * k}" fill="#121212"/>`);
  for (const s of L.slots) {
    const col = bad.has(s.index) ? '#E53935' : '#00C853';
    parts.push(`<rect x="${(s.cx - s.geom.footW / 2) * k}" y="${(s.cy - s.geom.footH / 2) * k}" width="${s.geom.footW * k}" height="${s.geom.footH * k}" fill="none" stroke="${col}" stroke-opacity=".5"/>`);
    parts.push(s.geom.hole.shape === 'circle' ? `<circle cx="${s.cx * k}" cy="${s.cy * k}" r="${(s.geom.hole.d / 2) * k}" fill="#121212" stroke="${col}"/>`
      : `<rect x="${(s.cx - s.geom.hole.w / 2) * k}" y="${(s.cy - s.geom.hole.h / 2) * k}" width="${s.geom.hole.w * k}" height="${s.geom.hole.h * k}" fill="#121212" stroke="${col}"/>`);
    parts.push(`<text x="${s.cx * k}" y="${(s.cy + s.geom.footH / 2) * k + 9}" font-size="8" fill="#B0B0B0" text-anchor="middle">${esc(s.label.replace(/^.* /, ''))}</text>`);
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${wPx}" height="${h + 12}" viewBox="0 0 ${wPx} ${h + 12}">${parts.join('')}</svg>`;
}

export function openPatchPanel(c: PanelCtx) {
  document.getElementById('ppdialog')?.remove();
  const mine = () => (c.library.myPack()?.devices ?? []).filter((d) => d.tags?.includes('patch-panel'));
  let spec: PanelSpec = { model: 'Patch panel 16 × XLR', standard: '19', heightU: 1, depthMm: 40, groups: [{ type: 'xlr3', count: 16 }] };
  let editKey: string | undefined;
  const o = document.createElement('div'); o.id = 'ppdialog';
  o.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.7);display:flex;align-items:center;justify-content:center;z-index:10';
  o.innerHTML = `<div class="dlg" style="width:820px;max-height:92vh;overflow:auto"><h2>Kreator patch panelu</h2>
    <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:flex-end">
      <label style="flex:2;display:flex;flex-direction:column;gap:2px">Model<input id="pp-model"></label><label style="flex:1;display:flex;flex-direction:column;gap:2px">Producent<input id="pp-man" placeholder="Własny"></label>
      <label style="display:flex;flex-direction:column;gap:2px">Edytuj zapisany<select id="pp-edit"><option value="">(nowy panel)</option>${mine().map((d) => `<option value="${esc(d.key)}">${esc(d.model)}</option>`).join('')}</select></label></div>
    <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:flex-end">
      <label style="display:flex;flex-direction:column;gap:2px">Standard<select id="pp-std"><option value="19">19″</option><option value="10">10″</option><option value="custom">wymiar własny</option></select></label>
      <label style="display:flex;flex-direction:column;gap:2px">Wysokość [U]<select id="pp-u">${[1, 2, 3, 4].map((u) => `<option>${u}</option>`).join('')}</select></label>
      <label id="pp-cw-l" style="display:flex;flex-direction:column;gap:2px">Szer. [mm]<input id="pp-cw" style="width:80px"></label><label id="pp-ch-l" style="display:flex;flex-direction:column;gap:2px">Wys. [mm]<input id="pp-ch" style="width:80px"></label>
      <label style="display:flex;flex-direction:column;gap:2px">Głęb. [mm]<input id="pp-depth" style="width:70px"></label>
      <label style="display:flex;flex-direction:column;gap:2px">Rozstaw [mm]<input id="pp-pitch" style="width:70px" placeholder="auto"></label><label style="display:flex;flex-direction:column;gap:2px">Rzędy<input id="pp-rows" style="width:50px" placeholder="auto"></label></div>
    <h3 style="margin:10px 0 4px">Złącza</h3><table class="rt"><thead><tr><th>Typ</th><th>Liczba</th><th>Etykieta</th><th>Wycięcie [mm]</th><th></th></tr></thead><tbody id="pp-groups"></tbody></table>
    <button id="pp-add" style="margin:6px 0">+ Grupa złączy</button>
    <div id="pp-prev" style="margin:8px 0;overflow:auto"></div><div id="pp-msg" class="imp"></div>
    <div class="btns"><button id="pp-pdf">Rysunek PDF 1:1…</button><button id="pp-dxf">DXF…</button><button id="pp-cancel">Anuluj</button><button id="pp-save">Zapisz w Moich urządzeniach</button><button id="pp-saveadd" class="primary">Zapisz i dodaj do projektu</button></div></div>`;
  document.body.appendChild(o);
  const q = <T extends HTMLElement>(s: string) => o.querySelector(s) as T;
  o.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Escape') o.remove(); });
  const typeOpts = (sel: string) => PANEL_CONNECTORS.map((t) => `<option value="${t.id}"${t.id === sel ? ' selected' : ''}>${esc(t.label)}</option>`).join('');

  function fill() {
    q<HTMLInputElement>('#pp-model').value = spec.model; q<HTMLInputElement>('#pp-man').value = spec.manufacturer ?? '';
    q<HTMLSelectElement>('#pp-std').value = spec.standard; q<HTMLSelectElement>('#pp-u').value = String(spec.heightU);
    q<HTMLInputElement>('#pp-cw').value = String(spec.sizeMm?.width ?? ''); q<HTMLInputElement>('#pp-ch').value = String(spec.sizeMm?.height ?? '');
    q<HTMLInputElement>('#pp-depth').value = String(spec.depthMm ?? 40); q<HTMLInputElement>('#pp-pitch').value = spec.pitchMm ? String(spec.pitchMm) : ''; q<HTMLInputElement>('#pp-rows').value = spec.rows ? String(spec.rows) : '';
    q('#pp-groups').innerHTML = spec.groups.map((g, i) => `<tr data-i="${i}"><td><select data-f="type">${typeOpts(g.type)}</select></td><td><input data-f="count" type="number" min="1" max="96" value="${g.count}" style="width:60px"></td>
      <td><input data-f="label" value="${esc(g.label ?? '')}" placeholder="${esc(connectorOf(g.type)?.base ?? '')}" style="width:90px"></td>
      <td>${connectorOf(g.type)?.cutout === 'custom' ? `<input data-f="cw" value="${g.customMm?.w ?? ''}" placeholder="szer." style="width:50px"> × <input data-f="ch" value="${g.customMm?.h ?? ''}" placeholder="wys." style="width:50px">` : '—'}</td>
      <td><button data-del="${i}" title="Usuń grupę">✕</button></td></tr>`).join('');
  }
  function read() {
    const std = q<HTMLSelectElement>('#pp-std').value as PanelSpec['standard'];
    const groups = [...o.querySelectorAll<HTMLTableRowElement>('#pp-groups tr')].map((tr) => {
      const f = (n: string) => tr.querySelector<HTMLInputElement>(`[data-f="${n}"]`)?.value ?? '';
      const cw = num(f('cw')), ch = num(f('ch'));
      return { type: f('type'), count: Math.floor(num(f('count')) ?? 0), ...(f('label').trim() ? { label: f('label').trim() } : {}), ...(cw && ch ? { customMm: { w: cw, h: ch } } : {}) };
    });
    const cw = num(q<HTMLInputElement>('#pp-cw').value), ch = num(q<HTMLInputElement>('#pp-ch').value);
    spec = { model: q<HTMLInputElement>('#pp-model').value, manufacturer: q<HTMLInputElement>('#pp-man').value, standard: std, heightU: Number(q<HTMLSelectElement>('#pp-u').value),
      ...(std === 'custom' ? { sizeMm: { width: cw ?? 0, height: ch ?? 0 } } : {}), depthMm: num(q<HTMLInputElement>('#pp-depth').value) ?? 40,
      ...(num(q<HTMLInputElement>('#pp-pitch').value) ? { pitchMm: num(q<HTMLInputElement>('#pp-pitch').value) } : {}), ...(num(q<HTMLInputElement>('#pp-rows').value) ? { rows: Math.floor(num(q<HTMLInputElement>('#pp-rows').value)!) } : {}), groups };
  }
  let L = panelLayout(spec);
  function refresh() {
    const custom = spec.standard === 'custom';
    for (const id of ['#pp-cw-l', '#pp-ch-l']) q(id).style.display = custom ? 'flex' : 'none';
    q<HTMLSelectElement>('#pp-u').disabled = custom;
    L = panelLayout(spec);
    const errs = [...L.errors, ...(spec.model.trim() ? [] : ['Podaj model panelu'])];
    q('#pp-prev').innerHTML = panelSvg(L, 760);
    q('#pp-msg').innerHTML = `${L.slots.length} złączy · ${L.rows} ${L.rows === 1 ? 'rząd' : 'rzędy'} · rozstaw ${String(L.pitch).replace('.', ',')} mm · porty: ${L.slots.length * 2} (przód i tył, połączone przelotką)`
      + errs.map((e) => `<div style="color:#E53935" data-err>${esc(e)}</div>`).join('') + L.warnings.map((w) => `<div class="warn">${esc(w)}</div>`).join('');
    for (const id of ['#pp-save', '#pp-saveadd', '#pp-pdf', '#pp-dxf']) q<HTMLButtonElement>(id).disabled = errs.length > 0;
  }
  o.addEventListener('input', (e) => { if ((e.target as HTMLElement).id === 'pp-edit') return; read(); refresh(); });
  o.addEventListener('change', (e) => { const t = e.target as HTMLElement; if (t.dataset.f === 'type' || t.id === 'pp-std') { read(); fill(); refresh(); } });
  o.addEventListener('click', (e) => { const d = (e.target as HTMLElement).dataset.del; if (d !== undefined) { read(); spec.groups.splice(Number(d), 1); fill(); refresh(); } });
  q('#pp-add').addEventListener('click', () => { read(); spec.groups.push({ type: 'ethercon', count: 4 }); fill(); refresh(); });
  q('#pp-edit').addEventListener('change', () => {
    const key = q<HTMLSelectElement>('#pp-edit').value, d = mine().find((x) => x.key === key);
    const s = d && specFromDevice(d); if (!s) { editKey = undefined; return; }
    spec = { ...s }; editKey = key; fill(); refresh(); c.say(`Edycja „${d!.model}”: zapis utworzy nową wersję; projekty przyjmą ją przez aktualizację z biblioteki`);
  });
  q('#pp-cancel').addEventListener('click', () => o.remove());
  const base = () => spec.model.trim().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '') || 'patch-panel';
  q('#pp-pdf').addEventListener('click', async () => {
    const bytes = await patchPanelPdf(L, { fonts: await c.fonts(), title: spec.model, subtitle: spec.standard === 'custom' ? 'wymiar własny' : `${spec.standard}″ ${spec.heightU}U` });
    const n = await c.saveFile(bytes, base(), 'pdf'); if (n) c.say(`Zapisano ${n}`);
  });
  q('#pp-dxf').addEventListener('click', async () => { const n = await c.saveFile(new TextEncoder().encode(panelDxf(L)), base(), 'dxf'); if (n) c.say(`Zapisano ${n}`); });
  const save = async (andAdd: boolean) => {
    const key = editKey ?? deviceKeyFor(spec.model.trim(), (c.library.myPack()?.devices ?? []).map((d) => d.key));
    const dev = panelDevice(spec, key);
    try {
      const r = await c.library.saveDevices([dev], () => 'replace'); o.remove();
      c.say(r.skipped.length ? 'Ten panel jest już zapisany bez zmian' : r.replaced.length ? `Zapisano nową wersję „${dev.model}” (zaktualizuj projekt z biblioteki)` : `Zapisano „${dev.model}” w Moich urządzeniach`);
      if (andAdd) c.addToProject?.(`${MY_PACK_ID}/${key}`, dev.model);
    } catch (e) { c.say(String((e as Error).message)); }
  };
  q('#pp-save').addEventListener('click', () => void save(false));
  q('#pp-saveadd').addEventListener('click', () => void save(true));
  fill(); refresh();
  q<HTMLInputElement>('#pp-model').focus();
}
