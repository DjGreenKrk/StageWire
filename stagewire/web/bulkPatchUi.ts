import type { Store } from '../src/store.ts';
import { cmd } from '../src/commands.ts';
import { usageOf } from '../src/editor/connect.ts';
import { planBulkPatch, rowsToApply, orderedPorts, maxCount, firstFreePort, defaultFilter, type PortFilter, type BulkPreview } from '../src/editor/bulkPatch.ts';

/** Okno Bulk Patch: zakres portów źródła → zakres portów celu, mapowanie 1:1, podgląd konfliktów, jedna transakcja. */
export interface BulkPatchCtx { store: Store; say: (s: string) => void; applied: () => void }

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
const LEVEL: Record<string, [string, string]> = { ok: ['✓', '#00C853'], warn: ['!', '#FFD54F'], no: ['✕', '#E53935'] };

export function openBulkPatch(c: BulkPatchCtx, fromId?: string, toId?: string) {
  const { store } = c;
  document.getElementById('bulkdialog')?.remove();
  const devices = Object.entries(store.state.equipment).sort((a, b) => a[1].name.localeCompare(b[1].name, 'pl'));
  if (devices.length < 2) { c.say('Bulk Patch wymaga co najmniej dwóch urządzeń'); return; }
  fromId = fromId && store.state.equipment[fromId] ? fromId : devices[0][0];
  toId = toId && store.state.equipment[toId] && toId !== fromId ? toId : devices.find(([id]) => id !== fromId)![0];

  const o = document.createElement('div'); o.id = 'bulkdialog';
  o.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.7);display:flex;align-items:center;justify-content:center;z-index:10';
  const devOpts = (sel: string) => devices.map(([id, e]) => `<option value="${id}"${id === sel ? ' selected' : ''}>${esc(e.name)}</option>`).join('');
  const side = (k: 'a' | 'b', title: string, dev: string, filter: PortFilter) => `<div style="flex:1;min-width:0">
      <label>${title}<select id="bp-${k}-dev" style="display:block;width:100%;margin:4px 0 8px">${devOpts(dev)}</select></label>
      <label>Porty<select id="bp-${k}-flt" style="display:block;width:100%;margin:4px 0 8px">
        <option value="outputs"${filter === 'outputs' ? ' selected' : ''}>Wyjścia</option><option value="inputs"${filter === 'inputs' ? ' selected' : ''}>Wejścia</option><option value="all"${filter === 'all' ? ' selected' : ''}>Wszystkie</option></select></label>
      <label>Od portu<select id="bp-${k}-start" style="display:block;width:100%;margin:4px 0 8px"></select></label></div>`;
  o.innerHTML = `<div class="dlg" style="width:760px"><h2>Bulk Patch: połącz zakres portów</h2>
    <p class="imp">Porty źródła łączone są po kolei z portami celu (1:1, od wybranych portów). Zajęte porty nie są nadpisywane: takie wiersze zostaną pominięte. Całość to jeden krok cofania (Ctrl+Z).</p>
    <div style="display:flex;gap:12px;align-items:flex-start">${side('a', 'Źródło', fromId, defaultFilter(store.state, fromId, 'from'))}
      <button id="bp-swap" title="Zamień źródło i cel" style="margin-top:22px">⇄</button>${side('b', 'Cel', toId, defaultFilter(store.state, toId, 'to'))}</div>
    <div style="display:flex;gap:12px;align-items:center;flex-wrap:wrap"><label>Liczba połączeń <input id="bp-count" type="number" min="1" style="width:90px;margin-left:6px"></label>
      <span id="bp-max" class="imp"></span>
      <label class="chk"><input id="bp-warn" type="checkbox"> Połącz także wiersze z uwagami (niezgodny sygnał, złącze lub kierunek)</label></div>
    <div class="rwrap"><table class="rt"><thead><tr><th></th><th>#</th><th>Źródło</th><th>Cel</th><th>Sygnał</th><th>Uwagi</th></tr></thead><tbody id="bp-rows"></tbody></table></div>
    <div id="bp-sum" class="imp" style="margin-bottom:10px"></div>
    <div class="btns"><button id="bp-cancel">Anuluj</button><button id="bp-go" class="primary">Połącz</button></div></div>`;
  document.body.appendChild(o);
  const q = <T extends HTMLElement>(s: string) => o.querySelector(s) as T;
  // dopóki okno jest otwarte, klawisze nie trafiają do edytora (Delete, Ctrl+Z); Esc zamyka okno
  const close = () => { document.removeEventListener('keydown', keys, true); o.remove(); };
  function keys(e: KeyboardEvent) {
    if (!o.isConnected) { document.removeEventListener('keydown', keys, true); return; }
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); return; }
    if (!o.contains(e.target as Node)) e.stopPropagation(); // fokus poza oknem: nie przekazuj do edytora
  }
  o.addEventListener('keydown', (e) => e.stopPropagation()); // pola okna działają normalnie, edytor nie dostaje klawiszy
  document.addEventListener('keydown', keys, true);

  const use = usageOf(store.state);
  let countTouched = false;
  const sideOf = (k: 'a' | 'b') => ({ instanceId: q<HTMLSelectElement>(`#bp-${k}-dev`).value, startPortId: q<HTMLSelectElement>(`#bp-${k}-start`).value, filter: q<HTMLSelectElement>(`#bp-${k}-flt`).value as PortFilter });
  function fillStart(k: 'a' | 'b', keep?: string) {
    const s = sideOf(k), ports = orderedPorts(store.state, s.instanceId, s.filter);
    const sel = keep && ports.some((x) => x.portId === keep) ? keep : firstFreePort(store.state, s.instanceId, s.filter, use);
    q(`#bp-${k}-start`).innerHTML = ports.length
      ? ports.map((x) => `<option value="${x.portId}"${x.portId === sel ? ' selected' : ''}>${esc(x.label)}${use.load.get(`${s.instanceId}/${x.portId}`) ? ' (zajęty)' : ''}</option>`).join('')
      : '<option value="">(brak portów)</option>';
  }
  let preview: BulkPreview = { rows: [], ok: 0, warn: 0, no: 0 };
  function refresh() {
    const from = sideOf('a'), to = sideOf('b');
    const max = maxCount(store.state, { from, to });
    const cnt = q<HTMLInputElement>('#bp-count');
    if (!countTouched || Number(cnt.value) > max) cnt.value = String(max);
    q('#bp-max').textContent = `maks. ${max}`;
    preview = from.instanceId === to.instanceId ? { rows: [], ok: 0, warn: 0, no: 0 } : planBulkPatch(store.state, { from, to, count: Number(cnt.value) || 0 });
    const S = store.state, lbl = (iid: string, pid: string) => pid ? esc(S.definitions[S.equipment[iid].definitionId].revisions[String(S.equipment[iid].definitionRevision)].ports[pid]?.label ?? pid) : '—';
    const sig = (k: string) => k ? esc((S.registries[k]?.name as string | undefined) ?? k) : '—';
    q('#bp-rows').innerHTML = preview.rows.map((r) => { const [m, col] = LEVEL[r.level];
      return `<tr data-level="${r.level}"><td style="color:${col};font-weight:700">${m}</td><td>${r.index + 1}</td><td>${esc(S.equipment[r.from.instanceId]?.name ?? '')} · ${lbl(r.from.instanceId, r.from.portId)}</td><td>${esc(S.equipment[r.to.instanceId]?.name ?? '')} · ${lbl(r.to.instanceId, r.to.portId)}</td><td>${r.level === 'no' ? '—' : sig(r.signalKey)}</td><td style="color:${r.level === 'ok' ? '#B0B0B0' : col}">${r.reasons.map(esc).join('; ')}</td></tr>`; }).join('');
    const incl = q<HTMLInputElement>('#bp-warn').checked, n = rowsToApply(preview, incl).length;
    const skipped = preview.rows.length - n;
    q('#bp-sum').innerHTML = from.instanceId === to.instanceId ? '<b class="warn">Źródło i cel to to samo urządzenie.</b>'
      : `Zgodne: <b>${preview.ok}</b> · z uwagami: <b style="color:#FFD54F">${preview.warn}</b> · konflikty: <b style="color:#E53935">${preview.no}</b>${skipped ? ` — pominięte zostanie ${skipped}` : ''}`;
    const go = q<HTMLButtonElement>('#bp-go'); go.disabled = n === 0; go.textContent = n ? `Połącz ${n}` : 'Połącz';
  }
  for (const k of ['a', 'b'] as const) {
    q(`#bp-${k}-dev`).addEventListener('change', () => { q<HTMLSelectElement>(`#bp-${k}-flt`).value = defaultFilter(store.state, sideOf(k).instanceId, k === 'a' ? 'from' : 'to'); fillStart(k); refresh(); });
    q(`#bp-${k}-flt`).addEventListener('change', () => { fillStart(k); refresh(); });
    q(`#bp-${k}-start`).addEventListener('change', refresh);
  }
  q('#bp-count').addEventListener('input', () => { countTouched = true; refresh(); });
  q('#bp-warn').addEventListener('change', refresh);
  q('#bp-swap').addEventListener('click', () => {
    const a = sideOf('a'), b = sideOf('b');
    q<HTMLSelectElement>('#bp-a-dev').value = b.instanceId; q<HTMLSelectElement>('#bp-b-dev').value = a.instanceId;
    q<HTMLSelectElement>('#bp-a-flt').value = b.filter; q<HTMLSelectElement>('#bp-b-flt').value = a.filter;
    fillStart('a', b.startPortId); fillStart('b', a.startPortId); refresh();
  });
  q('#bp-cancel').addEventListener('click', close);
  q('#bp-go').addEventListener('click', () => {
    const rows = rowsToApply(preview, q<HTMLInputElement>('#bp-warn').checked);
    if (!rows.length) return;
    const S = store.state, a = S.equipment[rows[0].from.instanceId].name, b = S.equipment[rows[0].to.instanceId].name;
    try {
      store.dispatch(`Bulk Patch ${a} → ${b} (${rows.length})`, cmd.bulkConnect(rows));
      close(); c.applied();
      c.say(`Połączono ${rows.length} ${rows.length === 1 ? 'port' : 'portów'}: ${a} → ${b}${preview.rows.length > rows.length ? ` (pominięto ${preview.rows.length - rows.length})` : ''}`);
    } catch (e) { c.say(String((e as Error).message)); refresh(); }
  });
  fillStart('a'); fillStart('b'); refresh();
  q<HTMLSelectElement>('#bp-a-start').focus();
}
