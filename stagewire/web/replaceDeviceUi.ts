import type { Store } from '../src/store.ts';
import type { Project, Id, DefinitionRevision } from '../src/types.ts';
import { searchCatalog, catalogEntries, catalogTarget, installCatalogDefinition } from '../src/catalog/index.ts';
import { definitionIdOf } from '../src/pack.ts';
import { proposePortMap, previewReplace, replaceInstance, candidatesFor, mapOf, type PortMap, type PortProposal, type ReplaceTarget, type MapBasis } from '../src/replaceDevice.ts';

/** Okno „Zamień urządzenie…” (#8): wybór modelu, mapowanie portów do poprawienia, podgląd skutków, jedna transakcja. */
export interface ReplaceCtx { store: Store; say: (s: string) => void; applied: () => void }

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
const BASIS: Record<MapBasis, string> = { name: 'ta sama nazwa', order: 'wg kolejności', compatible: 'jedyny zgodny', manual: 'ręcznie', none: 'brak odpowiednika' };
const plural = (n: number, one: string, few: string, many: string) => `${n} ${n === 1 ? one : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 10 || n % 100 >= 20) ? few : many}`;

interface Choice { key: string; label: string; sub: string; target: (p: Project) => ReplaceTarget | undefined; install: (d: Project) => Id }

/** Modele do wyboru: katalog (wszystkie pakiety) i definicje projektu spoza katalogu albo zmienione względem pakietu. */
function choices(p: Project, query: string, currentDef: Id): Choice[] {
  const out: Choice[] = searchCatalog(query).map((e) => ({
    key: 'cat:' + e.key, label: `${e.manufacturer} ${e.model}`, sub: `${e.category} · ${e.packName}`,
    target: (q) => catalogTarget(q, e.key), install: (d) => installCatalogDefinition(e.key)(d),
  }));
  const inCatalog = new Set(catalogEntries.map((x) => definitionIdOf(x.packId, x.devKey)));
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  for (const [defId, def] of Object.entries(p.definitions)) {
    if (inCatalog.has(defId) && def.latestRevision === 1) continue;
    const rev = def.revisions[String(def.latestRevision)], label = `${rev.manufacturer} ${rev.model}`;
    if (!words.every((w) => label.toLowerCase().includes(w))) continue;
    out.push({ key: 'def:' + defId, label, sub: `w tym projekcie · rewizja ${def.latestRevision}${defId === currentDef ? ' (obecny model)' : ''}`, target: (q) => ({ defId, revision: q.definitions[defId].latestRevision, rev: q.definitions[defId].revisions[String(q.definitions[defId].latestRevision)] }), install: () => defId });
  }
  return out;
}

export function openReplaceDevice(c: ReplaceCtx, instanceId: Id) {
  const { store } = c;
  document.getElementById('repldialog')?.remove();
  const S = () => store.state;
  const inst = S().equipment[instanceId]; if (!inst) return;
  const oldRev = S().definitions[inst.definitionId].revisions[String(inst.definitionRevision)];
  const o = document.createElement('div'); o.id = 'repldialog';
  o.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.7);display:flex;align-items:center;justify-content:center;z-index:10';
  o.innerHTML = `<div class="dlg" style="width:860px"><h2>Zamień urządzenie „${esc(inst.name)}”</h2>
    <p class="imp">Obecny model: <b>${esc(oldRev.manufacturer)} ${esc(oldRev.model)}</b>. Nazwa, miejsce na planie, w racku i w sali oraz połączenia do portów z odpowiednikiem zostają (te same kable, numery i długości). Całość to jeden krok cofania (Ctrl+Z).</p>
    <div style="display:flex;gap:8px;align-items:flex-end"><label style="flex:1">Szukaj modelu<input id="rd-q" style="display:block;width:100%;margin-top:4px" placeholder="producent, model, kategoria"></label>
      <label style="flex:1.4">Nowy model<select id="rd-model" style="display:block;width:100%;margin-top:4px"></select></label></div>
    <div id="rd-body"></div>
    <div class="btns"><button id="rd-cancel">Anuluj</button><button id="rd-go" class="primary" disabled>Zamień</button></div></div>`;
  document.body.appendChild(o);
  const q = <T extends HTMLElement>(s: string) => o.querySelector(s) as T;
  const close = () => { document.removeEventListener('keydown', keys, true); o.remove(); };
  function keys(e: KeyboardEvent) {
    if (!o.isConnected) { document.removeEventListener('keydown', keys, true); return; }
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); return; }
    if (!o.contains(e.target as Node)) e.stopPropagation();
  }
  o.addEventListener('keydown', (e) => e.stopPropagation());
  document.addEventListener('keydown', keys, true);

  let list: Choice[] = [], choice: Choice | undefined, target: ReplaceTarget | undefined;
  let props: PortProposal[] = [], map: PortMap = {};
  const manual = new Set<Id>();

  function fillModels() {
    const keep = q<HTMLSelectElement>('#rd-model').value;
    list = choices(S(), q<HTMLInputElement>('#rd-q').value, inst.definitionId).filter((x) => { const t = x.target(S()); return !(t && t.defId === inst.definitionId && t.revision === inst.definitionRevision); });
    q('#rd-model').innerHTML = `<option value="">— wybierz (${list.length}) —</option>` + list.map((x) => `<option value="${esc(x.key)}"${x.key === keep ? ' selected' : ''}>${esc(x.label)} · ${esc(x.sub)}</option>`).join('');
    pick();
  }
  function pick() {
    const k = q<HTMLSelectElement>('#rd-model').value;
    const next = list.find((x) => x.key === k);
    if (next?.key !== choice?.key) { choice = next; target = choice?.target(S()); manual.clear(); props = target ? proposePortMap(S(), instanceId, target.rev) : []; map = mapOf(props); }
    render();
  }
  const portLabel = (rev: DefinitionRevision, id: Id | null) => (id ? rev.ports[id]?.label ?? id : '');
  const endText = (r: { instanceId: Id; portId: Id }) => { const p = S(), i = p.equipment[r.instanceId]; return `${esc(i.name)} · ${esc(p.definitions[i.definitionId].revisions[String(i.definitionRevision)].ports[r.portId]?.label ?? r.portId)}`; };

  function render() {
    const body = q('#rd-body'), go = q<HTMLButtonElement>('#rd-go');
    if (!target) { body.innerHTML = '<p class="imp">Wybierz model z biblioteki albo z projektu.</p>'; go.disabled = true; return; }
    const rows = props.map((x) => {
      const cur = map[x.oldPortId], cands = candidatesFor(S(), instanceId, x.oldPortId, target!.rev);
      const takenBy = (nid: Id) => Object.entries(map).some(([o, n]) => n === nid && o !== x.oldPortId);
      const basis: MapBasis = manual.has(x.oldPortId) ? (cur ? 'manual' : 'none') : x.basis;
      const amb = x.ambiguous && !manual.has(x.oldPortId);
      const flag = amb ? `<b style="color:#FFD54F">niejednoznaczne: wybierz (${x.candidates.map((id) => esc(portLabel(target!.rev, id))).join(' / ')})</b>` : !cur && x.connections ? '<b style="color:#E53935">brak odpowiednika</b>' : BASIS[basis];
      return `<tr data-port="${esc(x.oldPortId)}" data-state="${amb ? 'ambiguous' : cur ? 'mapped' : 'none'}"><td>${esc(oldRev.ports[x.oldPortId].label)}</td><td>${x.connections || ''}</td>
        <td><select data-old="${esc(x.oldPortId)}" style="min-height:34px;width:100%"><option value="">— bez odpowiednika —</option>${cands.map((nid) => `<option value="${esc(nid)}"${nid === cur ? ' selected' : ''}>${esc(portLabel(target!.rev, nid))}${takenBy(nid) ? ' (już przypisany)' : ''}</option>`).join('')}</select></td><td>${flag}</td></tr>`;
    }).join('');
    const pv = previewReplace(S(), instanceId, target, map);
    const keptCnx = new Set(pv.kept.map((k) => k.connectionId)).size;
    const p = S();
    const dropped = pv.dropped.map((d) => { const cn = p.connections[d.connectionId], num = cn.cableId ? p.cables[cn.cableId]?.number : undefined;
      return `<li>${endText(cn.from)} → ${endText(cn.to)}${num ? ` (kabel ${esc(num)})` : ''}${d.reason === 'signal' ? ' — nowy port nie przenosi sygnału' : ''}</li>`; }).join('');
    const over = pv.overCapacity.map((x) => `<li>Port „${esc(portLabel(target!.rev, x.newPortId))}” dostałby ${x.used} połączeń (pojemność ${x.capacity}): popraw mapowanie</li>`).join('');
    const ambOpen = props.filter((x) => x.ambiguous && !manual.has(x.oldPortId) && x.connections).length;
    body.innerHTML = `<div class="rwrap" style="max-height:40vh"><table class="rt"><thead><tr><th>Port obecnego modelu</th><th>Poł.</th><th>Port nowego modelu</th><th>Dopasowanie</th></tr></thead><tbody id="rd-rows">${rows}</tbody></table></div>
      <div id="rd-sum" class="imp">Zachowane połączenia: <b>${keptCnx}</b> · do usunięcia: <b style="color:${pv.dropped.length ? '#E53935' : 'inherit'}">${pv.dropped.length}</b>${pv.cablesRemoved ? ` (z ${plural(pv.cablesRemoved, 'kablem', 'kablami', 'kablami')})` : ''}${ambOpen ? ` · <b style="color:#FFD54F">niejednoznaczne porty z połączeniami: ${ambOpen}</b>` : ''}</div>
      ${over ? `<ul id="rd-over" style="color:#E53935;font-size:13px">${over}</ul>` : ''}
      ${dropped ? `<details open><summary class="imp">Połączenia do usunięcia</summary><ul id="rd-dropped" style="font-size:13px;margin:4px 0">${dropped}</ul></details>
        <label class="chk"><input id="rd-drop" type="checkbox"> Usuń ${plural(pv.dropped.length, 'połączenie', 'połączenia', 'połączeń')} bez odpowiednika</label>` : ''}
      ${pv.placement ? `<p id="rd-place" style="color:#E53935;font-size:13px;margin:6px 0">${pv.placement.kind === 'rack' ? 'Rack' : 'Szyna DIN'}: ${esc(pv.placement.problem)}</p>
        <label class="chk"><input id="rd-unplace" type="checkbox"> Zdejmij urządzenie ${pv.placement.kind === 'rack' ? 'z racka' : 'z szyny DIN'} (zostanie w projekcie bez pozycji)</label>` : ''}
      ${pv.warnings.length ? `<ul id="rd-warn" style="color:#FFD54F;font-size:13px">${pv.warnings.map((w) => `<li>${esc(w)}</li>`).join('')}</ul>` : ''}`;
    body.querySelectorAll<HTMLSelectElement>('select[data-old]').forEach((s) => s.addEventListener('change', () => { map = { ...map, [s.dataset.old!]: s.value || null }; manual.add(s.dataset.old!); render(); }));
    const gate = () => { go.disabled = !!pv.overCapacity.length || (!!pv.dropped.length && !q<HTMLInputElement>('#rd-drop')?.checked) || (!!pv.placement && !q<HTMLInputElement>('#rd-unplace')?.checked); };
    q('#rd-drop')?.addEventListener('change', gate); q('#rd-unplace')?.addEventListener('change', gate);
    gate();
  }

  q('#rd-q').addEventListener('input', fillModels);
  q('#rd-model').addEventListener('change', pick);
  q('#rd-cancel').addEventListener('click', close);
  q('#rd-go').addEventListener('click', () => {
    if (!choice || !target) return;
    const name = S().equipment[instanceId].name, model = target.rev.model, ch = choice, m = map;
    const opts = { dropConnections: !!q<HTMLInputElement>('#rd-drop')?.checked, unplace: !!q<HTMLInputElement>('#rd-unplace')?.checked };
    try {
      store.dispatch(`Zamień ${name} na ${model}`, (d) => { const defId = ch.install(d); replaceInstance(instanceId, defId, m, opts)(d); });
      close(); c.applied(); c.say(`Zamieniono „${name}” na ${model}`);
    } catch (e) { c.say(String((e as Error).message)); render(); }
  });
  fillModels();
  q<HTMLInputElement>('#rd-q').focus();
}
