import type { Store } from '../src/store.ts';
import { floorsOf } from '../src/floors.ts';
import { groupsOf } from '../src/groups.ts';
import { assemblyCmd, buildReport, crewsOf, filterLabel, reportCsv, reportPdf, REPORTS, WORK_STATUS, WORK_ORDER, RETURN_STATUS, type AssemblyFilter, type ReportKind, type Report, type WorkStatus, type ReturnStatus } from '../src/assembly.ts';
import latinUrl from '@fontsource/roboto/files/roboto-latin-400-normal.woff?url';
import latinExtUrl from '@fontsource/roboto/files/roboto-latin-ext-400-normal.woff?url';

/**
 * Dokumentacja montażowa (#23): okno z wyborem raportu (karty kabli i urządzeń, patchlista, packlista, demontaż i zwrot),
 * filtrem (piętro, sala, strefa, ekipa), edycją statusu w wierszach, zmianą statusu/ekipy dla wszystkich widocznych i eksportem CSV/PDF.
 */
export interface AssemblyCtx {
  store: Store;
  say(m: string): void;
  changed(): void;
  saveFile(bytes: Uint8Array, base: string, ext: string): Promise<string | undefined>;
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
const opts = (list: [string, string][], cur: string | undefined, empty: string) => `<option value="">${esc(empty)}</option>${list.map(([v, l]) => `<option value="${esc(v)}"${v === cur ? ' selected' : ''}>${esc(l)}</option>`).join('')}`;

export function openAssembly(c: AssemblyCtx) {
  document.getElementById('asmdialog')?.remove();
  const o = document.createElement('div'); o.id = 'asmdialog';
  o.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.7);display:flex;align-items:center;justify-content:center;z-index:10';
  document.body.appendChild(o);
  o.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Escape') o.remove(); });
  let kind: ReportKind = 'cable-cards'; const f: AssemblyFilter = {}; let rep: Report;
  const q = <T extends HTMLElement>(s: string) => o.querySelector(s) as T;
  const run = (label: string, m: Parameters<Store['dispatch']>[1]) => { try { c.store.dispatch(label, m); c.changed(); render(); } catch (e) { c.say(String((e as Error).message)); } };

  function render() {
    const p = c.store.state;
    rep = buildReport(p, kind, f); (window as any).__asm = { kind, rows: rep.rows.length, columns: rep.columns };
    const stCol = rep.columns.indexOf('Status'), retCol = kind === 'teardown' ? 0 : -1;
    const cell = (v: string, i: number, r: number) => {
      const t = rep.ids[r];
      if (i === stCol && t) return `<td><select class="as-st" data-r="${r}">${opts(WORK_ORDER.map((k) => [k, WORK_STATUS[k]]), Object.entries(WORK_STATUS).find(([, l]) => l === v)?.[0], 'bez statusu')}</select></td>`;
      if (i === retCol && t) return `<td><select class="as-ret" data-r="${r}">${opts(Object.entries(RETURN_STATUS) as [string, string][], Object.entries(RETURN_STATUS).find(([, l]) => l === v)?.[0], 'niezwrócony')}</select></td>`;
      return `<td${/BŁĄD/.test(v) ? ' class="warn"' : ''}>${esc(v)}</td>`;
    };
    const spaces = Object.entries<any>(p.spaces ?? {}).map(([k, s]) => [k, s.name] as [string, string]);
    o.innerHTML = `<div class="dlg" style="width:1100px;max-height:92vh;display:flex;flex-direction:column"><h2>Dokumentacja montażowa</h2>
      <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center">
        <select id="as-kind">${Object.entries(REPORTS).map(([k, l]) => `<option value="${k}"${k === kind ? ' selected' : ''}>${l}</option>`).join('')}</select>
        <select id="as-floor" title="Piętro">${opts(floorsOf(p).map(([k, fl]) => [k, fl.name]), f.floorId, 'wszystkie piętra')}</select>
        <select id="as-space" title="Sala">${opts(spaces, f.spaceId, 'wszystkie sale')}</select>
        <select id="as-group" title="Strefa (grupa na schemacie)">${opts(groupsOf(p).map(([k, g]) => [k, g.name]), f.groupId, 'wszystkie strefy')}</select>
        <select id="as-crew" title="Ekipa">${opts(crewsOf(p).map((k) => [k, k]), f.crew, 'wszystkie ekipy')}</select>
      </div>
      <div class="imp" id="as-info" style="margin:6px 0">${esc(filterLabel(p, f))} · ${rep.rows.length} pozycji${rep.notes.length ? ' · ' + rep.notes.map(esc).join(' ') : ''}</div>
      <div class="rwrap" style="flex:1;overflow:auto"><table class="rt"><thead><tr>${rep.columns.map((h) => `<th>${esc(h)}</th>`).join('')}</tr></thead><tbody id="as-rows">${rep.rows.map((row, r) => `<tr>${row.map((v, i) => cell(v, i, r)).join('')}</tr>`).join('')}</tbody></table>${rep.rows.length ? '' : '<div class="none">Brak pozycji dla wybranego filtra</div>'}</div>
      ${rep.ids.some(Boolean) ? `<div style="display:flex;gap:6px;align-items:center;margin-top:8px;flex-wrap:wrap"><span class="imp">Wszystkie widoczne (${rep.ids.filter(Boolean).length}):</span>
        ${kind === 'teardown' ? `<select id="as-allret">${opts(Object.entries(RETURN_STATUS) as [string, string][], undefined, 'niezwrócony')}</select><button id="as-allret-go">Ustaw stan zwrotu</button>` : `<select id="as-allst">${opts(WORK_ORDER.map((k) => [k, WORK_STATUS[k]]), undefined, 'bez statusu')}</select><button id="as-allst-go">Ustaw status</button>`}
        <input id="as-crewin" placeholder="Ekipa, np. Wizja" style="width:12em"><button id="as-crew-go">Ustaw ekipę</button></div>` : ''}
      <div class="btns"><button id="as-csv">CSV…</button><button id="as-pdf">PDF…</button><button id="as-close" class="primary">Zamknij</button></div></div>`;
    for (const i of o.querySelectorAll('input')) i.addEventListener('keydown', (ev) => ev.stopPropagation());
    q('#as-kind').addEventListener('change', (e) => { kind = (e.target as HTMLSelectElement).value as ReportKind; render(); });
    for (const [id, key] of [['#as-floor', 'floorId'], ['#as-space', 'spaceId'], ['#as-group', 'groupId'], ['#as-crew', 'crew']] as const) q(id).addEventListener('change', (e) => { const v = (e.target as HTMLSelectElement).value; if (v) f[key] = v; else delete f[key]; render(); });
    o.querySelectorAll<HTMLSelectElement>('.as-st').forEach((s) => s.addEventListener('change', () => run('Status montażu', assemblyCmd.setStatus([rep.ids[Number(s.dataset.r)]!], (s.value || null) as WorkStatus | null))));
    o.querySelectorAll<HTMLSelectElement>('.as-ret').forEach((s) => s.addEventListener('change', () => run('Stan zwrotu', assemblyCmd.setReturn([rep.ids[Number(s.dataset.r)]!.id], (s.value || null) as ReturnStatus | null))));
    const targets = () => rep.ids.filter((t): t is NonNullable<typeof t> => !!t);
    o.querySelector('#as-allst-go')?.addEventListener('click', () => run('Status montażu', assemblyCmd.setStatus(targets(), (q<HTMLSelectElement>('#as-allst').value || null) as WorkStatus | null)));
    o.querySelector('#as-allret-go')?.addEventListener('click', () => run('Stan zwrotu', assemblyCmd.setReturn(targets().map((t) => t.id), (q<HTMLSelectElement>('#as-allret').value || null) as ReturnStatus | null)));
    o.querySelector('#as-crew-go')?.addEventListener('click', () => run('Ekipa', assemblyCmd.setCrew(targets(), q<HTMLInputElement>('#as-crewin').value || null)));
    q('#as-close').addEventListener('click', () => o.remove());
    q('#as-csv').addEventListener('click', async () => { const n = await c.saveFile(new TextEncoder().encode(reportCsv(rep)), rep.title.toLowerCase().replace(/\s+/g, '-'), 'csv'); if (n) c.say(`Zapisano ${n}`); });
    q('#as-pdf').addEventListener('click', async () => {
      try {
        const get = async (u: string) => new Uint8Array(await (await fetch(u)).arrayBuffer());
        const r = await reportPdf(rep, { fonts: { latin: await get(latinUrl), latinExt: await get(latinExtUrl) }, projectName: c.store.state.name ?? 'Projekt', filter: filterLabel(c.store.state, f), date: new Date().toISOString().slice(0, 10) });
        (window as any).__asmPdf = { pages: r.pages };
        const n = await c.saveFile(r.bytes, rep.title.toLowerCase().replace(/\s+/g, '-'), 'pdf'); if (n) c.say(`Zapisano ${n}`);
      } catch (e) { c.say('Błąd eksportu PDF: ' + String(e)); }
    });
  }
  render();
}
