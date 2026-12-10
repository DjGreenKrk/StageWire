// Szablony systemów (#3 P1): wielokrotnego użytku fragmenty projektu (stanowisko FOH, rack, system konferencyjny, stanowisko ATEM, linia DMX).
// Plik `*.swtemplate.json` w otwartym formacie: urządzenia, połączenia i kable z zaznaczenia, ich definicje (żeby szablon działał w projekcie
// bez tych urządzeń w bibliotece), wpisy rejestrów, układ na schemacie i porty graniczne (połączenia do urządzeń spoza zaznaczenia).
// Wstawienie nadaje nowe ID wszystkim obiektom i jest jednym krokiem cofania.
import type { Project, Id, Definition, EquipmentInstance, Connection, Cable, RegistryEntry, DefinitionRevision } from './types.ts';
import type { Mutator } from './store.ts';
import { CommandError } from './store.ts';
import { newId } from './ids.ts';
import { VIEW_ID, nodeKey, setNodePositions } from './layout.ts';

export const TEMPLATE_FORMAT = 'stagewire-template/1';

/** Port graniczny: port urządzenia z szablonu, który w źródłowym projekcie był połączony z czymś spoza zaznaczenia. */
export interface BoundaryPort { instanceId: Id; portId: Id; signalKey: string; label: string; note: string }

export interface SystemTemplate {
  format: typeof TEMPLATE_FORMAT;
  id: string;
  name: string;
  description?: string;
  created?: string;
  registries: Record<string, RegistryEntry>;
  definitions: Record<Id, Definition>;
  equipment: Record<Id, EquipmentInstance>;
  connections: Record<Id, Connection>;
  cables: Record<Id, Cable>;
  /** Pozycje bloków na schemacie względem lewego górnego bloku szablonu. */
  layout: Record<Id, { x: number; y: number }>;
  boundary: BoundaryPort[];
}

const clone = <T>(o: T): T => JSON.parse(JSON.stringify(o));
const canon = (v: unknown): string => JSON.stringify(v, (_k, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1))) : x));
const slug = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/ł/g, 'l').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'szablon';
/** Pola instancji, które wiążą ją z miejscem w konkretnym projekcie (sala, rack, szafa): nie trafiają do szablonu. */
const PLACE_FIELDS = ['zoneId', 'mount', 'din', 'plate', 'spaceId', 'floorId'];

/** Szablon z zaznaczonych urządzeń. Połączenia wewnątrz zaznaczenia są kopiowane, połączenia na zewnątrz stają się portami granicznymi. */
export function makeTemplate(p: Project, ids: Id[], name: string, description = ''): SystemTemplate {
  const sel = new Set(ids.filter((id) => p.equipment[id]));
  if (!sel.size) throw new CommandError('Zaznacz co najmniej jedno urządzenie');
  if (!name.trim()) throw new CommandError('Podaj nazwę szablonu');
  const t: SystemTemplate = { format: TEMPLATE_FORMAT, id: slug(name), name: name.trim(), ...(description.trim() ? { description: description.trim() } : {}), created: new Date().toISOString().slice(0, 10),
    registries: {}, definitions: {}, equipment: {}, connections: {}, cables: {}, layout: {}, boundary: [] };
  const regs = new Set<string>();
  const usedRevs = new Map<Id, Set<string>>();
  for (const id of sel) {
    const inst = clone(p.equipment[id]);
    for (const f of PLACE_FIELDS) delete (inst as Record<string, unknown>)[f];
    t.equipment[id] = inst;
    (usedRevs.get(inst.definitionId) ?? usedRevs.set(inst.definitionId, new Set()).get(inst.definitionId)!).add(String(inst.definitionRevision));
  }
  for (const [defId, revs] of usedRevs) {
    const def = p.definitions[defId];
    const revisions = Object.fromEntries([...revs].map((r) => [r, clone(def.revisions[r])]));
    t.definitions[defId] = { latestRevision: Math.max(...[...revs].map(Number)), revisions };
    for (const rev of Object.values(revisions)) for (const port of Object.values(rev.ports)) { regs.add(port.connectorKey); for (const s of port.signalKeys) regs.add(s); }
  }
  const portLabel = (iid: Id, pid: Id) => { const i = p.equipment[iid]; return i.portOverrides?.[pid]?.label ?? p.definitions[i.definitionId].revisions[String(i.definitionRevision)].ports[pid]?.label ?? pid; };
  for (const [cid, c] of Object.entries(p.connections)) {
    const a = sel.has(c.from.instanceId), b = sel.has(c.to.instanceId);
    if (a && b) {
      t.connections[cid] = clone(c); regs.add(c.signalKey);
      if (c.cableId && p.cables[c.cableId]) { const cab = clone(p.cables[c.cableId]); delete cab.number; t.cables[c.cableId] = cab; regs.add(cab.cableTypeKey); }
    } else if (a || b) {
      const inside = a ? c.from : c.to, outside = a ? c.to : c.from;
      t.boundary.push({ instanceId: inside.instanceId, portId: inside.portId, signalKey: c.signalKey, label: `${p.equipment[inside.instanceId].name} · ${portLabel(inside.instanceId, inside.portId)}`,
        note: `w źródle: ${p.equipment[outside.instanceId]?.name ?? '?'} · ${portLabel(outside.instanceId, outside.portId)}` });
      regs.add(c.signalKey);
    }
  }
  for (const k of regs) { const r = p.registries[k]; if (r) t.registries[k] = clone(r); }
  for (const k of Object.values(t.registries).flatMap((r) => (r.endPairs ?? []).flat())) if (p.registries[k] && !t.registries[k]) t.registries[k] = clone(p.registries[k]);
  const nodes = p.views?.[VIEW_ID]?.nodes ?? {};
  const pos = [...sel].map((id) => [id, nodes[nodeKey(id)]] as const).filter(([, n]) => n && typeof n.x === 'number');
  const minX = Math.min(...pos.map(([, n]) => n.x)), minY = Math.min(...pos.map(([, n]) => n.y));
  for (const [id, n] of pos) t.layout[id] = { x: n.x - minX, y: n.y - minY };
  return t;
}

/** Sprawdzenie pliku szablonu (import): format, spójność referencji wewnątrz szablonu. Zwraca listę błędów po polsku. */
export function checkTemplate(raw: unknown): { template?: SystemTemplate; errors: string[] } {
  const errors: string[] = [], t = raw as SystemTemplate;
  if (!t || typeof t !== 'object') return { errors: ['Plik nie jest szablonem StageWire'] };
  if (t.format !== TEMPLATE_FORMAT) return { errors: [`Nieznany format szablonu: ${String(t.format)} (oczekiwano ${TEMPLATE_FORMAT})`] };
  if (typeof t.name !== 'string' || !t.name.trim()) errors.push('Brak nazwy szablonu');
  for (const k of ['registries', 'definitions', 'equipment', 'connections', 'cables', 'layout'] as const) if (!t[k] || typeof t[k] !== 'object') errors.push(`Brak sekcji ${k}`);
  if (!Array.isArray(t.boundary)) errors.push('Brak sekcji boundary');
  if (errors.length) return { errors };
  for (const [id, i] of Object.entries(t.equipment)) {
    const rev = t.definitions[i.definitionId]?.revisions[String(i.definitionRevision)];
    if (!rev) { errors.push(`Urządzenie ${i.name ?? id}: brak definicji w szablonie`); continue; }
    for (const port of Object.values(rev.ports)) for (const k of [port.connectorKey, ...port.signalKeys]) if (!t.registries[k]) errors.push(`Urządzenie ${i.name}: brak wpisu rejestru ${k}`);
  }
  const hasPort = (r: { instanceId: Id; portId: Id }) => { const i = t.equipment[r.instanceId]; return !!i && !!t.definitions[i.definitionId]?.revisions[String(i.definitionRevision)]?.ports[r.portId]; };
  for (const [cid, c] of Object.entries(t.connections)) {
    if (!hasPort(c.from) || !hasPort(c.to)) errors.push(`Połączenie ${cid}: port spoza szablonu`);
    if (c.cableId && !t.cables[c.cableId]) errors.push(`Połączenie ${cid}: brak kabla ${c.cableId}`);
  }
  for (const b of t.boundary) if (!hasPort(b)) errors.push(`Port graniczny ${b.label}: nie ma go w szablonie`);
  return errors.length ? { errors: [...new Set(errors)].slice(0, 20) } : { template: t, errors: [] };
}

export interface InsertResult { ids: Record<Id, Id>; addedDefinitions: string[]; addedRevisions: string[] }

/** Unikalna nazwa instancji: „Nazwa” albo „Nazwa (2)”, „Nazwa (3)”… */
function freeName(name: string, used: Set<string>): string {
  if (!used.has(name)) { used.add(name); return name; }
  const base = name.replace(/ \(\d+\)$/, '');
  for (let n = 2; ; n++) { const c = `${base} (${n})`; if (!used.has(c)) { used.add(c); return c; } }
}

/**
 * Wstawienie szablonu jako jeden krok cofania. Wszystkie obiekty dostają nowe ID, referencje są przepisywane.
 * Definicje: ta sama definicja z identyczną rewizją w projekcie = użyta; brak definicji = dołączona z szablonu;
 * definicja o tym ID, ale bez takiej rewizji = rewizja dopisana jako nowa (istniejące instancje zostają na swoich).
 * `at` = pozycja lewego górnego bloku na schemacie. `report` dostaje wynik (mapa ID, dołączone definicje).
 */
export function insertTemplate(t: SystemTemplate, at: { x: number; y: number }, report?: (r: InsertResult) => void): Mutator {
  return (d) => {
    const res: InsertResult = { ids: {}, addedDefinitions: [], addedRevisions: [] };
    for (const [k, r] of Object.entries(t.registries)) if (!d.registries[k]) d.registries[k] = clone(r);
    const revMap = new Map<string, number>(); // `${defId}@${rev}` → rewizja w projekcie
    for (const [defId, def] of Object.entries(t.definitions)) {
      const cur = d.definitions[defId];
      if (!cur) { d.definitions[defId] = clone(def); for (const r of Object.keys(def.revisions)) revMap.set(`${defId}@${r}`, Number(r)); res.addedDefinitions.push(defId); continue; }
      for (const [r, rev] of Object.entries(def.revisions)) {
        const same = Object.entries(cur.revisions).find(([, x]) => canon(x) === canon(rev));
        if (same) { revMap.set(`${defId}@${r}`, Number(same[0])); continue; }
        const n = cur.latestRevision + 1; cur.revisions[String(n)] = clone(rev) as DefinitionRevision; cur.latestRevision = n;
        revMap.set(`${defId}@${r}`, n); res.addedRevisions.push(`${defId}@${n}`);
      }
    }
    const names = new Set(Object.values(d.equipment).map((e) => e.name));
    for (const [id, inst] of Object.entries(t.equipment)) {
      const nid = newId('eqi'); res.ids[id] = nid;
      d.equipment[nid] = { ...clone(inst), definitionRevision: revMap.get(`${inst.definitionId}@${inst.definitionRevision}`) ?? inst.definitionRevision, name: freeName(inst.name, names) };
    }
    const cabMap: Record<Id, Id> = {};
    for (const [id, cab] of Object.entries(t.cables)) { const nid = newId('cbl'); cabMap[id] = nid; res.ids[id] = nid; d.cables[nid] = clone(cab); }
    for (const [id, c] of Object.entries(t.connections)) {
      const nid = newId('cnx'); res.ids[id] = nid;
      d.connections[nid] = { ...clone(c), from: { instanceId: res.ids[c.from.instanceId], portId: c.from.portId }, to: { instanceId: res.ids[c.to.instanceId], portId: c.to.portId }, cableId: c.cableId ? cabMap[c.cableId] ?? null : c.cableId };
    }
    const moves: Record<Id, { x: number; y: number }> = {};
    let fallback = 0;
    for (const id of Object.keys(t.equipment)) { const l = t.layout[id]; moves[res.ids[id]] = l ? { x: at.x + l.x, y: at.y + l.y } : { x: at.x + 260 * fallback++, y: at.y - 220 }; }
    setNodePositions(moves)(d);
    report?.(res);
  };
}

/** Bounding box układu szablonu (do miejsca wstawienia). */
export function templateSize(t: SystemTemplate): { w: number; h: number } {
  const xs = Object.values(t.layout).map((l) => l.x), ys = Object.values(t.layout).map((l) => l.y);
  return { w: xs.length ? Math.max(...xs) + 240 : 240, h: ys.length ? Math.max(...ys) + 200 : 200 };
}

export const templateFileName = (t: SystemTemplate) => `${slug(t.name)}.swtemplate.json`;
export const templateJson = (t: SystemTemplate) => JSON.stringify(t, null, 2) + '\n';
