import type { Store } from '../src/store.ts';
import { makeTemplate, insertTemplate, checkTemplate, templateJson, templateFileName, type SystemTemplate, type InsertResult } from '../src/templates.ts';

/**
 * Szablony systemów w interfejsie: zapis zaznaczenia jako szablonu, biblioteka szablonów użytkownika (pamięć programu, `localStorage`),
 * wstawianie (jeden krok cofania), eksport i import plików `*.swtemplate.json`.
 */
export interface TemplatesCtx {
  store: Store;
  say(m: string): void;
  /** Lewy górny róg miejsca wstawienia na schemacie (wolne miejsce pod istniejącymi blokami). */
  origin(): { x: number; y: number };
  /** Po wstawieniu: przebudowa schematu i zaznaczenie nowych bloków. */
  inserted(ids: string[]): void;
  saveFile(bytes: Uint8Array, base: string, ext: string): Promise<string | undefined>;
}

const KEY = 'stagewire.templates';
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
export function loadTemplates(): SystemTemplate[] { try { const a = JSON.parse(localStorage.getItem(KEY) ?? '[]'); return Array.isArray(a) ? a.filter((t) => !checkTemplate(t).errors.length) : []; } catch { return []; } }
function storeTemplates(list: SystemTemplate[]) { localStorage.setItem(KEY, JSON.stringify(list)); }
/** Dopisuje szablon (ta sama nazwa = podmiana). */
export function addTemplate(t: SystemTemplate): 'added' | 'replaced' {
  const list = loadTemplates(), i = list.findIndex((x) => x.name === t.name);
  if (i >= 0) list[i] = t; else list.push(t);
  storeTemplates(list); return i >= 0 ? 'replaced' : 'added';
}

function overlay(id: string, html: string): HTMLDivElement {
  document.getElementById(id)?.remove();
  const o = document.createElement('div'); o.id = id;
  o.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.7);display:flex;align-items:center;justify-content:center;z-index:10';
  o.innerHTML = html; document.body.appendChild(o);
  o.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Escape') o.remove(); });
  return o;
}

/** Okno „Zapisz jako szablon”: nazwa, opis, podsumowanie (urządzenia, połączenia, porty graniczne). */
export function openSaveTemplate(c: TemplatesCtx, ids: string[]) {
  let t: SystemTemplate;
  try { t = makeTemplate(c.store.state, ids, 'Szablon'); } catch (e) { c.say(String((e as Error).message)); return; }
  const o = overlay('tpldialog', `<div class="dlg" style="width:520px"><h2>Zapisz jako szablon systemu</h2>
    <label>Nazwa<input id="tp-name" placeholder="np. Stanowisko ATEM"></label><label>Opis<input id="tp-desc" placeholder="opcjonalnie"></label>
    <div class="imp">Urządzeń: <b>${Object.keys(t.equipment).length}</b> · połączeń: <b>${Object.keys(t.connections).length}</b> · kabli: <b>${Object.keys(t.cables).length}</b> (bez numerów) · definicji: <b>${Object.keys(t.definitions).length}</b></div>
    ${t.boundary.length ? `<div class="imp">Porty graniczne (połączenia do urządzeń spoza zaznaczenia, w szablonie zostaną wolne):<ul style="margin:4px 0 0 16px;padding:0">${t.boundary.map((b) => `<li>${esc(b.label)} <span style="color:#888">(${esc(b.note)})</span></li>`).join('')}</ul></div>` : ''}
    <div class="imp">Sala, rack i szafa nie są zapisywane: po wstawieniu urządzenia trafiają tylko na schemat.</div>
    <div class="btns"><button id="tp-cancel">Anuluj</button><button id="tp-save" class="primary">Zapisz szablon</button></div></div>`);
  const q = <T extends HTMLElement>(s: string) => o.querySelector(s) as T;
  q('#tp-cancel').addEventListener('click', () => o.remove());
  q('#tp-save').addEventListener('click', () => {
    try {
      const tt = makeTemplate(c.store.state, ids, q<HTMLInputElement>('#tp-name').value, q<HTMLInputElement>('#tp-desc').value);
      const r = addTemplate(tt); o.remove();
      c.say(`${r === 'replaced' ? 'Zastąpiono' : 'Zapisano'} szablon „${tt.name}” (Menu → Szablony systemów…)`);
    } catch (e) { c.say(String((e as Error).message)); }
  });
  q<HTMLInputElement>('#tp-name').focus();
}

/** Okno biblioteki szablonów: wstaw, eksportuj, usuń, importuj z pliku. */
export function openTemplates(c: TemplatesCtx) {
  const o = overlay('tpllib', `<div class="dlg" style="width:640px"><h2>Szablony systemów</h2>
    <div class="imp">Zapisujesz je z zaznaczenia na schemacie („Zapisz jako szablon…” w panelu zaznaczenia). Wstawienie tworzy nowe urządzenia i połączenia (jeden krok cofania).</div>
    <div class="rwrap"><table class="rt"><thead><tr><th>Szablon</th><th>Zawartość</th><th></th></tr></thead><tbody id="tl-rows"></tbody></table></div>
    <div class="btns"><label class="btnlike" style="cursor:pointer"><input id="tl-file" type="file" accept=".json,application/json" hidden><span>Importuj z pliku…</span></label><button id="tl-close" class="primary">Zamknij</button></div></div>`);
  const q = <T extends HTMLElement>(s: string) => o.querySelector(s) as T;
  const render = () => {
    const list = loadTemplates();
    q('#tl-rows').innerHTML = list.length ? list.map((t, i) => `<tr data-i="${i}"><td><b>${esc(t.name)}</b>${t.description ? `<br><span style="color:#888">${esc(t.description)}</span>` : ''}</td>
      <td>${Object.keys(t.equipment).length} urz. · ${Object.keys(t.connections).length} poł.${t.boundary.length ? ` · ${t.boundary.length} gran.` : ''}</td>
      <td style="white-space:nowrap"><button data-act="ins" class="primary">Wstaw</button> <button data-act="exp">Eksport…</button> <button data-act="del" class="danger" title="Usuń z biblioteki">✕</button></td></tr>`).join('')
      : '<tr><td colspan="3">Brak szablonów. Zaznacz urządzenia na schemacie i użyj „Zapisz jako szablon…”.</td></tr>';
  };
  o.addEventListener('click', async (e) => {
    const b = (e.target as HTMLElement).closest('button'); const act = b?.dataset.act; if (!act) return;
    const i = Number(b!.closest('tr')!.dataset.i), list = loadTemplates(), t = list[i]; if (!t) return;
    if (act === 'ins') {
      let res: InsertResult | undefined;
      try { c.store.dispatch(`Wstaw szablon ${t.name}`, insertTemplate(t, c.origin(), (r) => (res = r))); }
      catch (err) { c.say(String((err as Error).message)); return; }
      o.remove();
      const ids = Object.keys(t.equipment).map((k) => res!.ids[k]);
      c.inserted(ids);
      c.say(`Wstawiono „${t.name}”: ${ids.length} urządzeń${res!.addedDefinitions.length ? `, dołączone definicje: ${res!.addedDefinitions.length}` : ''}${t.boundary.length ? `, porty graniczne do podłączenia: ${t.boundary.length}` : ''}`);
    } else if (act === 'exp') {
      const n = await c.saveFile(new TextEncoder().encode(templateJson(t)), templateFileName(t).replace(/\.swtemplate\.json$/, '-szablon'), 'json'); if (n) c.say(`Zapisano ${n}`);
    } else if (act === 'del') { storeTemplates(list.filter((_, j) => j !== i)); render(); c.say(`Usunięto szablon „${t.name}”`); }
  });
  q('#tl-file').addEventListener('change', async () => {
    const f = q<HTMLInputElement>('#tl-file').files?.[0]; if (!f) return;
    let raw: unknown; try { raw = JSON.parse(await f.text()); } catch { c.say('Plik nie jest poprawnym JSON'); return; }
    const r = checkTemplate(raw);
    if (!r.template) { c.say(`Nie zaimportowano: ${r.errors.slice(0, 3).join('; ')}`); return; }
    const how = addTemplate(r.template); render(); c.say(`${how === 'replaced' ? 'Zastąpiono' : 'Zaimportowano'} szablon „${r.template.name}”`);
  });
  q('#tl-close').addEventListener('click', () => o.remove());
  render();
}
