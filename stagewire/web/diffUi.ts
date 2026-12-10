import type { Project } from '../src/types.ts';
import { openProject } from '../src/format.ts';
import { diffProjects, diffSummary, diffCsv, diffPdf, DIFF_CATEGORIES, NO_CHANGES, type ProjectDiff, type ChangeKind } from '../src/projectDiff.ts';
import latinUrl from '@fontsource/roboto/files/roboto-latin-400-normal.woff?url';
import latinExtUrl from '@fontsource/roboto/files/roboto-latin-ext-400-normal.woff?url';

/**
 * Rewizje projektu (#22) w interfejsie: „Porównaj z plikiem…” w menu ☰. Wybrany plik (.stagewire albo .json, dowolna obsługiwana
 * wersja formatu) to stan starszy, otwarty projekt to stan nowszy. Raport zmian w oknie, z filtrem kategorii, do CSV i PDF.
 */
export interface DiffCtx {
  project(): Project;
  say(m: string): void;
  saveFile(bytes: Uint8Array, base: string, ext: string): Promise<string | undefined>;
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
const COLOR: Record<ChangeKind, string> = { dodane: '#00C853', usunięte: '#E53935', zmienione: '#FFB300' };

/** Odczyt pliku do porównania: .stagewire przez openProject (migracja), .json jako surowy JSON (migracja w diffProjects). */
export async function readProjectFile(name: string, bytes: Uint8Array): Promise<{ raw?: unknown; error?: string }> {
  if (/\.json$/i.test(name)) { try { return { raw: JSON.parse(new TextDecoder().decode(bytes)) }; } catch { return { error: 'Plik nie jest poprawnym JSON' }; } }
  const r = openProject(bytes);
  if (r.status === 'ok') return { raw: r.project };
  return { error: r.status === 'error' ? r.errors.slice(0, 3).join('; ') : `Plik w nowszym formacie ${r.manifest.formatVersion}` };
}

export function openDiff(c: DiffCtx) {
  document.getElementById('diffdialog')?.remove();
  const o = document.createElement('div'); o.id = 'diffdialog';
  o.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.7);display:flex;align-items:center;justify-content:center;z-index:10';
  o.innerHTML = `<div class="dlg" style="width:900px;max-height:90vh;display:flex;flex-direction:column"><h2>Porównanie z inną wersją projektu</h2>
    <div class="imp">Wybierz starszą wersję projektu (.stagewire albo .json). Zmiany są liczone od niej do otwartego projektu, po stałych ID obiektów: zmiana nazwy jest zmianą, nie usunięciem.</div>
    <div style="display:flex;gap:8px;align-items:center;margin:8px 0"><label class="btnlike" style="cursor:pointer"><input id="df-file" type="file" accept=".stagewire,.json,application/json" hidden><span>Wybierz plik…</span></label><span id="df-name" class="imp"></span>
      <select id="df-cat" style="margin-left:auto"><option value="">wszystkie kategorie</option>${DIFF_CATEGORIES.map((k) => `<option>${k}</option>`).join('')}</select></div>
    <div id="df-sum" class="imp" style="min-height:18px"></div>
    <div class="rwrap" style="flex:1;overflow:auto"><table class="rt"><thead><tr><th>Kategoria</th><th>Zmiana</th><th>Obiekt</th><th>Szczegóły</th></tr></thead><tbody id="df-rows"></tbody></table></div>
    <div class="btns"><button id="df-csv" disabled>CSV…</button><button id="df-pdf" disabled>PDF…</button><button id="df-close" class="primary">Zamknij</button></div></div>`;
  document.body.appendChild(o);
  o.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Escape') o.remove(); });
  const q = <T extends HTMLElement>(s: string) => o.querySelector(s) as T;
  let d: ProjectDiff | undefined, other = '';
  const render = () => {
    if (!d) return;
    const cat = q<HTMLSelectElement>('#df-cat').value, rows = d.changes.filter((x) => !cat || x.category === cat);
    q('#df-sum').textContent = d.changes.length ? `${diffSummary(d)}${d.migrated.length ? ` · plik zmigrowany (${d.migrated.join(', ')})` : ''}` : NO_CHANGES;
    q('#df-rows').innerHTML = rows.map((x) => `<tr data-kind="${x.kind}"><td>${esc(x.category)}</td><td style="color:${COLOR[x.kind]}">${x.kind}</td><td>${esc(x.name)}</td><td>${x.details.map(esc).join('<br>')}</td></tr>`).join('');
    q<HTMLButtonElement>('#df-csv').disabled = q<HTMLButtonElement>('#df-pdf').disabled = !d.changes.length;
  };
  q('#df-cat').addEventListener('change', render);
  q('#df-file').addEventListener('change', async () => {
    const f = q<HTMLInputElement>('#df-file').files?.[0]; if (!f) return;
    const r = await readProjectFile(f.name, new Uint8Array(await f.arrayBuffer()));
    if (r.error) { q('#df-sum').textContent = `Nie można porównać: ${r.error}`; d = undefined; q('#df-rows').innerHTML = ''; return; }
    try { d = diffProjects(r.raw, c.project()); } catch (e) { q('#df-sum').textContent = `Nie można porównać: ${(e as Error).message}`; return; }
    other = f.name.replace(/\.(stagewire|json)$/i, ''); q('#df-name').textContent = f.name; (window as any).__lastDiff = d; render();
  });
  q('#df-close').addEventListener('click', () => o.remove());
  q('#df-csv').addEventListener('click', async () => { if (!d) return; const n = await c.saveFile(new TextEncoder().encode(diffCsv(d)), `zmiany-od-${other}`, 'csv'); if (n) c.say(`Zapisano ${n}`); });
  q('#df-pdf').addEventListener('click', async () => {
    if (!d) return;
    try {
      const get = async (u: string) => new Uint8Array(await (await fetch(u)).arrayBuffer());
      const r = await diffPdf(d, { fonts: { latin: await get(latinUrl), latinExt: await get(latinExtUrl) }, title: `Zmiany w projekcie ${c.project().name ?? ''}`.trim(), date: new Date().toISOString().slice(0, 10) });
      (window as any).__lastDiffPdf = { pages: r.pages, size: r.bytes.length };
      const n = await c.saveFile(r.bytes, `zmiany-od-${other}`, 'pdf'); if (n) c.say(`Zapisano ${n}`);
    } catch (e) { c.say('Błąd eksportu PDF: ' + String(e)); }
  });
}
