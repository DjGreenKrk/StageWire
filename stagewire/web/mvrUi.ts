import type { Project, Id } from '../src/types.ts';
import type { Store } from '../src/store.ts';
import { gdtfFromZip, gdtfPack, type GdtfImport } from '../src/gdtf.ts';
import type { PackDevice } from '../src/pack.ts';
import { installPack, loadedPacks, catalogEntries, addFromCatalog, uniqueName } from '../src/catalog/index.ts';
import { dmxCmd, dmxFootprint, dmxOf, gdtfOf, revisionOf, dmxIssues } from '../src/dmx.ts';
import { mvrExport, readMvr, planMvrImport, applyMvrImport, unsupportedText, type MvrScene, type MvrApplyPlan } from '../src/mvr.ts';
import { newId } from '../src/ids.ts';

/**
 * MVR i GDTF (#26) w interfejsie: „MVR i GDTF…” w menu ☰ (eksport sceny, import sceny do sali, import definicji GDTF do katalogu)
 * oraz pole „Adres DMX” we właściwościach urządzenia z wejściem DMX albo definicją GDTF.
 */
export interface MvrCtx {
  store: Store;
  say(m: string): void;
  saveFile(bytes: Uint8Array, base: string, ext: string): Promise<string | undefined>;
  changed(): void;
  version?: string;
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
export const GDTF_PACK_ID = 'user-gdtf';

/** Dołącza urządzenia GDTF do pakietu użytkownika „Import GDTF” (ten sam FixtureTypeID albo klucz = zastąpienie). */
export function installGdtf(imports: GdtfImport[]): { errors: string[]; keys: string[] } {
  const prev = loadedPacks().find((p) => p.id === GDTF_PACK_ID);
  const fid = (d: PackDevice) => (d.ext?.gdtf as { fixtureTypeId?: string } | undefined)?.fixtureTypeId || d.key;
  const incoming = new Map(imports.map((g) => [fid(g.device), g.device]));
  const kept = (prev?.devices ?? []).filter((d) => !incoming.has(fid(d)));
  const taken = new Set(kept.map((d) => d.key)), devices = [...kept];
  for (const d of incoming.values()) { let k = d.key, n = 2; while (taken.has(k)) k = `${d.key}-${n++}`; taken.add(k); devices.push({ ...d, key: k }); }
  const ver = prev ? prev.version.replace(/(\d+)$/, (m) => String(Number(m) + 1)) : '1.0.0';
  const plan = installPack(gdtfPack(devices, GDTF_PACK_ID, ver));
  return { errors: plan.errors, keys: [...incoming.values()].map((d) => devices.find((x) => fid(x) === fid(d))!.key) };
}
const catalogKeyForSpec = (spec: string) => catalogEntries.find((e) => (e.device.ext?.gdtf as { file?: string } | undefined)?.file === spec)?.key;

export function openMvr(c: MvrCtx) {
  document.getElementById('mvrdialog')?.remove();
  const p = () => c.store.state;
  const spaces = Object.entries<any>(p().spaces ?? {}).filter(([, s]) => (s.boundary?.length ?? 0) >= 3);
  const o = document.createElement('div'); o.id = 'mvrdialog';
  o.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.7);display:flex;align-items:center;justify-content:center;z-index:10';
  o.innerHTML = `<div class="dlg" style="width:820px;max-height:90vh;display:flex;flex-direction:column"><h2>MVR i GDTF</h2>
    <div class="imp">MVR to scena dla programów wizualizacji i konsol: oprawy z położeniem, obrotem, plikiem i trybem GDTF oraz adresem DMX. Eksportowane są urządzenia z definicją GDTF albo adresem DMX, ustawione na planie. Plików GDTF nie dołączamy: program odbiorcy musi je mieć.</div>
    <h3>Eksport</h3>
    <div style="display:flex;gap:8px;align-items:center"><button id="mv-export">Eksportuj MVR…</button><span id="mv-exsum" class="imp"></span></div>
    <h3>Import sceny MVR</h3>
    <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap"><label class="btnlike" style="cursor:pointer"><input id="mv-file" type="file" accept=".mvr" hidden><span>Wybierz plik .mvr…</span></label>
      <label>Sala docelowa <select id="mv-space">${spaces.map(([id, s]) => `<option value="${id}">${esc(s.name)}</option>`).join('')}</select></label>
      <button id="mv-apply" class="primary" disabled>Zastosuj import</button></div>
    <div id="mv-sum" class="imp" style="min-height:18px;margin-top:6px"></div>
    <div class="rwrap" style="flex:1;overflow:auto;max-height:260px"><table class="rt"><thead><tr><th>Oprawa</th><th>GDTF / tryb</th><th>Adres</th><th>Położenie [mm]</th><th>Działanie</th></tr></thead><tbody id="mv-rows"></tbody></table></div>
    <h3>Definicje GDTF</h3>
    <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap"><label class="btnlike" style="cursor:pointer"><input id="gd-file" type="file" accept=".gdtf" multiple hidden><span>Importuj pliki .gdtf…</span></label><button id="gd-save" disabled>Zapisz pakiet GDTF…</button></div>
    <div id="gd-sum" class="imp" style="min-height:18px;white-space:pre-line"></div>
    <div class="btns"><button id="mv-close" class="primary">Zamknij</button></div></div>`;
  document.body.appendChild(o);
  o.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Escape') o.remove(); });
  const q = <T extends HTMLElement>(s: string) => o.querySelector(s) as T;
  if (!spaces.length) q('#mv-sum').textContent = 'Import sceny wymaga sali z obrysem na planie.';
  q('#mv-close').addEventListener('click', () => o.remove());
  q('#gd-save').toggleAttribute('disabled', !loadedPacks().some((x) => x.id === GDTF_PACK_ID));

  q('#mv-export').addEventListener('click', async () => {
    const { bytes, report } = mvrExport(p(), { version: c.version });
    const sk = report.skipped.length ? ` · pominięte (${report.skipped.length}): ${report.skipped.map((s) => `${s.name} (${s.reason})`).join(', ')}` : '';
    q('#mv-exsum').textContent = `Opraw w scenie: ${report.exported}${sk}`;
    (window as any).__lastMvr = { bytes, report };
    if (!report.exported) { c.say('Brak opraw do eksportu: nadaj adres DMX albo użyj definicji z GDTF i ustaw urządzenia na planie'); return; }
    const n = await c.saveFile(bytes, 'scena', 'mvr'); if (n) c.say(`Zapisano ${n}`);
  });

  let scene: MvrScene | undefined, plan: MvrApplyPlan | undefined;
  const renderPlan = () => {
    if (!scene) return;
    for (const g of Object.values(scene.gdtf)) void g; // definicje z archiwum są już w katalogu
    plan = planMvrImport(p(), scene, catalogKeyForSpec);
    const act = new Map<string, string>([...plan.update.map((u) => [u.f.uuid, `aktualizacja: ${p().equipment[u.instId].name}`] as [string, string]), ...plan.create.map((x) => [x.f.uuid, 'nowe urządzenie'] as [string, string]), ...plan.missing.map((f) => [f.uuid, 'pominięta: brak definicji GDTF'] as [string, string])]);
    q('#mv-rows').innerHTML = scene.fixtures.map((f) => `<tr data-act="${esc(act.get(f.uuid) ?? '')}"><td>${esc(f.name)}${f.fixtureId ? ` <span class="imp">#${esc(f.fixtureId)}</span>` : ''}</td><td>${esc(f.gdtfSpec || '—')}${f.gdtfMode ? ` / ${esc(f.gdtfMode)}` : ''}</td><td>${f.address ? `${f.address.universe}.${f.address.address}` : '—'}</td><td>${Math.round(f.x)}, ${Math.round(f.y)}, ${Math.round(f.z)}${f.deg ? ` · ${f.deg}°` : ''}</td><td>${esc(act.get(f.uuid) ?? '')}</td></tr>`).join('');
    const parts = [`Opraw: ${scene.fixtures.length} (aktualizacja ${plan.update.length}, nowe ${plan.create.length}, bez definicji ${plan.missing.length})`];
    if (scene.unsupported.length) parts.push(`Nieobsługiwane elementy pominięte: ${unsupportedText(scene)}`);
    for (const pr of scene.problems.slice(0, 5)) parts.push(pr);
    q('#mv-sum').textContent = parts.join(' · ');
    q<HTMLButtonElement>('#mv-apply').disabled = !spaces.length || !(plan.update.length + plan.create.length);
    (window as any).__lastMvrPlan = { update: plan.update.length, create: plan.create.length, missing: plan.missing.length, unsupported: scene.unsupported.map((u) => u.name) };
  };
  q('#mv-file').addEventListener('change', async () => {
    const f = q<HTMLInputElement>('#mv-file').files?.[0]; if (!f) return;
    try { scene = readMvr(new Uint8Array(await f.arrayBuffer())); } catch (e) { q('#mv-sum').textContent = `Nie można odczytać: ${(e as Error).message}`; scene = undefined; q('#mv-rows').innerHTML = ''; return; }
    const g = Object.values(scene.gdtf);
    if (g.length) { const r = installGdtf(g); if (r.errors.length) scene.problems.push(`GDTF z archiwum: ${r.errors.slice(0, 2).join('; ')}`); else q('#gd-save').removeAttribute('disabled'); }
    renderPlan();
  });
  q('#mv-apply').addEventListener('click', () => {
    if (!plan) return;
    const spaceId = q<HTMLSelectElement>('#mv-space').value;
    const names = new Set(Object.values(p().equipment).map((e) => e.name));
    try {
      c.store.dispatch('Import MVR', applyMvrImport(plan, spaceId, (d, x) => {
        const id = newId('eqi'), name = names.has(x.f.name) ? uniqueName(x.f.name, names) : x.f.name; names.add(name);
        if (x.defId) d.equipment[id] = { definitionId: x.defId, definitionRevision: d.definitions[x.defId].latestRevision, name, supply: 'unknown', portOverrides: {} };
        else addFromCatalog(x.catalogKey!, name, id)(d);
        if (x.f.fixtureId) (d.equipment[id] as { tag?: string }).tag = x.f.fixtureId.slice(0, 40);
        return id;
      }));
      c.say(`Zaimportowano scenę MVR: ${plan.update.length} zaktualizowanych, ${plan.create.length} nowych${plan.missing.length ? `, ${plan.missing.length} pominiętych (brak definicji GDTF: zaimportuj pliki .gdtf i powtórz)` : ''}`);
      c.changed(); renderPlan();
    } catch (e) { c.say(String((e as Error).message)); }
  });

  q('#gd-file').addEventListener('change', async () => {
    const files = [...(q<HTMLInputElement>('#gd-file').files ?? [])]; if (!files.length) return;
    const ok: GdtfImport[] = [], lines: string[] = [];
    for (const f of files) {
      try { const g = gdtfFromZip(new Uint8Array(await f.arrayBuffer()), { file: f.name }); ok.push(g); lines.push(`${f.name}: ${g.device.manufacturer} ${g.device.model}, ${g.device.ports.length} portów, trybów DMX ${((g.device.ext?.gdtf as any)?.modes ?? []).length}${g.notes.length ? `\n  uwagi: ${g.notes.join(' ')}` : ''}${g.skipped.length ? `\n  pominięto: ${g.skipped.join(', ')}` : ''}`); }
      catch (e) { lines.push(`${f.name}: ${(e as Error).message}`); }
    }
    if (ok.length) {
      const r = installGdtf(ok);
      if (r.errors.length) lines.push(`Nie dodano do katalogu: ${r.errors.slice(0, 3).join('; ')}`);
      else { lines.push(`Dodano do katalogu (pakiet „Import GDTF”, dane niezweryfikowane): ${r.keys.length}. Wstaw urządzenia z biblioteki jak każde inne.`); q('#gd-save').removeAttribute('disabled'); c.changed(); }
    }
    q('#gd-sum').textContent = lines.join('\n');
    (window as any).__lastGdtf = { ok: ok.length, lines };
    if (scene) renderPlan();
  });
  q('#gd-save').addEventListener('click', async () => {
    const pk = loadedPacks().find((x) => x.id === GDTF_PACK_ID); if (!pk) return;
    const n = await c.saveFile(new TextEncoder().encode(JSON.stringify(pk, null, 2) + '\n'), 'import-gdtf.swpack', 'json'); if (n) c.say(`Zapisano ${n}: wczytaj go w Bibliotece, aby mieć te definicje po ponownym uruchomieniu`);
  });
}

// ---------- pole adresu DMX we właściwościach ----------
const hasDmxInput = (p: Project, id: Id) => { const r = revisionOf(p, id); return !!(gdtfOf(r) || Object.values(r?.ports ?? {}).some((x) => x.signalKeys.includes('std/dmx') && x.direction !== 'out')); };

export function dmxFieldHtml(p: Project, id: Id): string {
  if (!hasDmxInput(p, id)) return '';
  const a = dmxOf(p, id), g = gdtfOf(revisionOf(p, id)), { mode, channels } = dmxFootprint(p, id);
  const issues = dmxIssues(p).filter((i) => i.ids.includes(id) && i.code !== 'V-065');
  const modeCtl = g?.modes.length ? `<select id="p-dmx-mode">${g.modes.map((m) => `<option value="${esc(m.name)}"${m.name === mode ? ' selected' : ''}>${esc(m.name)} (${m.channels} kan.)</option>`).join('')}</select>` : '';
  const range = a && channels ? `${a.universe}.${a.address}–${a.address + channels - 1}` : a ? 'liczba kanałów nieznana' : 'brak adresu';
  return `<div class="dmxf" style="margin-top:8px"><div class="gl">Adres DMX</div>
    <div style="display:flex;gap:6px;align-items:center"><label>U<input id="p-dmx-u" type="number" min="1" max="32768" style="width:64px" value="${a?.universe ?? ''}"></label><label>Adres<input id="p-dmx-a" type="number" min="1" max="512" style="width:64px" value="${a?.address ?? ''}"></label>${modeCtl}</div>
    <div class="meta" id="p-dmx-info">${esc(range)}${issues.length ? ` · <b class="warn">${esc(issues.map((i) => i.text).join('; '))}</b>` : ''}</div></div>`;
}

export function bindDmxField(el: HTMLElement, id: Id, c: Pick<MvrCtx, 'store' | 'say' | 'changed'>) {
  const u = el.querySelector('#p-dmx-u') as HTMLInputElement | null, a = el.querySelector('#p-dmx-a') as HTMLInputElement | null, m = el.querySelector('#p-dmx-mode') as HTMLSelectElement | null;
  if (!u || !a) return;
  const apply = () => {
    const cur = dmxOf(c.store.state, id);
    try {
      if (!u.value && !a.value) { if (cur) c.store.dispatch('Usuń adres DMX', dmxCmd.setAddress(id, null)); }
      else if (u.value && a.value) c.store.dispatch('Adres DMX', dmxCmd.setAddress(id, { universe: Number(u.value), address: Number(a.value), ...(m?.value ? { mode: m.value } : {}) }));
      else return;
      c.changed();
    } catch (e) { c.say(String((e as Error).message)); u.value = String(cur?.universe ?? ''); a.value = String(cur?.address ?? ''); }
  };
  for (const x of [u, a]) { x.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') x.blur(); }); x.addEventListener('change', apply); }
  m?.addEventListener('change', () => { if (u.value && a.value) apply(); else c.say('Najpierw podaj universe i adres'); });
}
