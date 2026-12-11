// Eksport i import MVR (My Virtual Rig, DIN SPEC 15801): ZIP z GeneralSceneDescription.xml (+ opcjonalnie pliki .gdtf).
// Eksportujemy oprawy (urządzenia z definicją GDTF albo adresem DMX) ustawione na planie: położenie i obrót w układzie budynku
// (mm, oś Z w górę, obrót wokół Z przeciwnie do wskazówek zegara), plik i tryb GDTF, adres DMX, FixtureID.
// Mapowanie i lista pomijanych elementów: docs/mvp/MVR-GDTF-MAPPING.md.
import { zipSync, unzipSync, strToU8, strFromU8 } from 'fflate';
import type { Project, Id } from './types.ts';
import { CommandError, type Mutator } from './store.ts';
import { parseXml, find, findAll, child, names, xmlEsc, type XmlEl } from './xml.ts';
import { effectivePosition, spaceOrigin, placementKey } from './plan.ts';
import { dmxOf, dmxFootprint, gdtfOf, revisionOf } from './dmx.ts';
import { gdtfFromZip, type GdtfImport } from './gdtf.ts';

export const MVR_VER = { major: 1, minor: 6 };

/** Deterministyczny UUID z tekstu (ten sam projekt i urządzenie → ten sam UUID przy każdym eksporcie). */
export function stableUuid(s: string): string {
  const h = [0x811c9dc5, 0x01000193 ^ 0x9e3779b9, 0x85ebca6b, 0xc2b2ae35].map((seed) => {
    let x = seed >>> 0;
    for (let i = 0; i < s.length; i++) { x ^= s.charCodeAt(i); x = Math.imul(x, 0x01000193) >>> 0; }
    x ^= x >>> 15; x = Math.imul(x, 0x2c1b3c6d) >>> 0; x ^= x >>> 12; return x >>> 0;
  });
  const hex = h.map((v) => v.toString(16).padStart(8, '0')).join('').split('');
  hex[12] = '5'; hex[16] = ((parseInt(hex[16], 16) & 3) | 8).toString(16);
  const t = hex.join('').toUpperCase();
  return `${t.slice(0, 8)}-${t.slice(8, 12)}-${t.slice(12, 16)}-${t.slice(16, 20)}-${t.slice(20)}`;
}
export const fixtureUuid = (p: Project, instId: Id) => stableUuid(`${p.id}/${instId}`);

const fmt = (v: number) => (Math.abs(v) < 1e-9 ? '0' : String(Math.round(v * 1e6) / 1e6));
/** Macierz MVR: {u}{v}{w}{o}, obrót wokół Z o `deg` (CCW), przesunięcie w mm. */
export function matrixText(x: number, y: number, z: number, deg: number): string {
  const r = (deg * Math.PI) / 180, c = Math.cos(r), s = Math.sin(r);
  return `{${fmt(c)},${fmt(s)},0}{${fmt(-s)},${fmt(c)},0}{0,0,1}{${fmt(x)},${fmt(y)},${fmt(z)}}`;
}
export function parseMatrix(t: string | undefined): { x: number; y: number; z: number; deg: number } {
  const g = [...(t ?? '').matchAll(/\{([^}]*)\}/g)].map((m) => m[1].split(',').map(Number));
  if (g.length < 4 || g.some((r) => r.length < 3 || r.some((v) => !Number.isFinite(v)))) return { x: 0, y: 0, z: 0, deg: 0 };
  const deg = Math.round(((Math.atan2(g[0][1], g[0][0]) * 180) / Math.PI) * 1000) / 1000;
  return { x: g[3][0], y: g[3][1], z: g[3][2], deg: ((deg % 360) + 360) % 360 };
}
/** Adres MVR: liczba bezwzględna (universe−1)·512 + adres albo zapis „universe.adres”. */
export function parseAddress(t: string): { universe: number; address: number } | undefined {
  const s = t.trim(), dot = /^(\d+)\.(\d+)$/.exec(s);
  if (dot) { const u = Number(dot[1]), a = Number(dot[2]); return u >= 1 && a >= 1 && a <= 512 ? { universe: u, address: a } : undefined; }
  const n = Number(s); if (!Number.isInteger(n) || n < 1) return undefined;
  return { universe: Math.floor((n - 1) / 512) + 1, address: ((n - 1) % 512) + 1 };
}
const absAddress = (u: number, a: number) => (u - 1) * 512 + a;

export interface MvrExportReport { exported: number; skipped: { id: Id; name: string; reason: string }[] }

/** Oprawy do eksportu: definicja z GDTF albo adres DMX. Reszta urządzeń nie jest częścią sceny MVR. */
const isFixture = (p: Project, id: Id) => !!(gdtfOf(revisionOf(p, id)) || dmxOf(p, id));

export function mvrSceneXml(p: Project, opts: { version?: string } = {}): { xml: string; report: MvrExportReport } {
  const report: MvrExportReport = { exported: 0, skipped: [] };
  const layers = new Map<string, { name: string; items: string[] }>();
  let seq = 0;
  for (const [id, inst] of Object.entries(p.equipment)) {
    if (!isFixture(p, id)) continue;
    const pos = effectivePosition(p, id);
    if (!pos) { report.skipped.push({ id, name: inst.name, reason: 'nie stoi na planie' }); continue; }
    const g = gdtfOf(revisionOf(p, id)), a = dmxOf(p, id), { mode } = dmxFootprint(p, id);
    const sp = p.spaces?.[pos.spaceId] as { floorId?: Id } | undefined, floor = sp?.floorId ? p.floors?.[sp.floorId] : undefined;
    const [ox, oy] = spaceOrigin(p, pos.spaceId), elev = floor?.elevationMm ?? 0;
    const deg = (p.placements?.[placementKey(id)] as { rotationDeg?: number } | undefined)?.rotationDeg ?? 0;
    const layerKey = sp?.floorId ?? '_', layerName = floor?.name ?? 'StageWire';
    const L = layers.get(layerKey) ?? layers.set(layerKey, { name: layerName, items: [] }).get(layerKey)!;
    seq++;
    const fid = inst.tag?.trim() || String(seq);
    L.items.push([
      `        <Fixture name="${xmlEsc(inst.name)}" uuid="${fixtureUuid(p, id)}">`,
      `          <Matrix>${matrixText(ox + pos.x, oy + pos.y, elev + pos.z, deg)}</Matrix>`,
      `          <GDTFSpec>${xmlEsc(g?.file ?? '')}</GDTFSpec>`,
      `          <GDTFMode>${xmlEsc(mode ?? '')}</GDTFMode>`,
      `          <FixtureID>${xmlEsc(fid)}</FixtureID>`,
      `          <FixtureIDNumeric>${/^\d+$/.test(fid) ? fid : seq}</FixtureIDNumeric>`,
      `          <UnitNumber>0</UnitNumber>`,
      a ? `          <Addresses><Address break="0">${absAddress(a.universe, a.address)}</Address></Addresses>` : '          <Addresses/>',
      `        </Fixture>`,
    ].join('\n'));
    report.exported++;
  }
  const body = [...layers.entries()].map(([k, L]) => `    <Layer name="${xmlEsc(L.name)}" uuid="${stableUuid(`${p.id}/layer/${k}`)}">\n      <ChildList>\n${L.items.join('\n')}\n      </ChildList>\n    </Layer>`).join('\n');
  const xml = `<?xml version="1.0" encoding="UTF-8" standalone="no"?>\n<GeneralSceneDescription verMajor="${MVR_VER.major}" verMinor="${MVR_VER.minor}" provider="StageWire" providerVersion="${xmlEsc(opts.version ?? '')}">\n  <UserData/>\n  <Scene>\n    <AUXData/>\n    <Layers>\n${body}\n    </Layers>\n  </Scene>\n</GeneralSceneDescription>\n`;
  return { xml, report };
}

/** Plik .mvr (ZIP). Plików GDTF nie dołączamy (nie przechowujemy ich; licencje źródeł) — odbiorca musi je mieć w swojej bibliotece. */
export function mvrExport(p: Project, opts: { version?: string } = {}): { bytes: Uint8Array; report: MvrExportReport } {
  const { xml, report } = mvrSceneXml(p, opts);
  return { bytes: zipSync({ 'GeneralSceneDescription.xml': strToU8(xml) }, { level: 6 }), report };
}

// ---------- import ----------
export interface MvrFixture { uuid: string; name: string; x: number; y: number; z: number; deg: number; gdtfSpec: string; gdtfMode: string; fixtureId: string; address?: { universe: number; address: number }; layer: string }
export interface MvrScene { fixtures: MvrFixture[]; gdtf: Record<string, GdtfImport>; unsupported: { name: string; count: number }[]; problems: string[] }

/** Elementy odczytywane przez import (HANDLED) i pomijane bez straty dla StageWire (SILENT); wszystkie inne trafiają do raportu „nieobsługiwane”. */
const HANDLED = new Set(['GeneralSceneDescription', 'Scene', 'Layers', 'Layer', 'ChildList', 'Fixture', 'Matrix', 'GDTFSpec', 'GDTFMode', 'Addresses', 'Address', 'FixtureID']);
const SILENT = new Set(['UserData', 'Data', 'AUXData', 'FixtureIDNumeric', 'UnitNumber', 'CustomId', 'CustomIdType']);
export function parseMvrScene(xml: string): Omit<MvrScene, 'gdtf'> {
  const doc = parseXml(xml), root = find(doc, 'GeneralSceneDescription');
  if (!root) throw new Error('To nie jest scena MVR (brak GeneralSceneDescription)');
  const problems: string[] = [], fixtures: MvrFixture[] = [];
  for (const layer of findAll(root, 'Layer')) {
    for (const f of findAll(layer, 'Fixture')) {
      const m = parseMatrix(child(f, 'Matrix')?.text);
      const addrEl = child(f, 'Addresses'), first = addrEl?.children.find((c) => c.name === 'Address' && (c.attrs.break ?? '0') === '0') ?? addrEl?.children.find((c) => c.name === 'Address');
      const address = first ? parseAddress(first.text) : undefined;
      if (first && !address) problems.push(`${f.attrs.name ?? f.attrs.uuid}: nieczytelny adres DMX „${first.text.trim()}”`);
      if (!child(f, 'Matrix')) problems.push(`${f.attrs.name ?? f.attrs.uuid}: brak Matrix, położenie 0,0,0 (oprawa w grupie lub z przesunięciem rodzica nie jest obsługiwana)`);
      fixtures.push({ uuid: (f.attrs.uuid ?? '').toUpperCase(), name: f.attrs.name ?? 'Oprawa', ...m, gdtfSpec: child(f, 'GDTFSpec')?.text.trim() ?? '', gdtfMode: child(f, 'GDTFMode')?.text.trim() ?? '', fixtureId: child(f, 'FixtureID')?.text.trim() ?? '', ...(address ? { address } : {}), layer: layer.attrs.name ?? '' });
    }
  }
  const counts = new Map<string, number>(); for (const c of root.children) if (c.name !== 'UserData') { counts.set(c.name, (counts.get(c.name) ?? 0) + 1); names(c, counts); }
  const unsupported: { name: string; count: number }[] = [];
  for (const [n, c] of counts) if (!HANDLED.has(n) && !SILENT.has(n)) unsupported.push({ name: n, count: c });
  for (const g of findAll(root, 'GroupObject')) for (const f of findAll(g, 'Fixture')) problems.push(`${f.attrs.name ?? f.attrs.uuid}: oprawa w grupie (GroupObject): przesunięcie grupy pominięte`);
  return { fixtures, unsupported: unsupported.sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)), problems };
}

/** Plik .mvr → scena z oprawami i definicjami z dołączonych plików GDTF. */
export function readMvr(bytes: Uint8Array): MvrScene {
  let files: Record<string, Uint8Array>;
  try { files = unzipSync(bytes); } catch { throw new Error('Plik MVR nie jest poprawnym archiwum ZIP'); }
  const x = files['GeneralSceneDescription.xml'];
  if (!x) throw new Error('Plik MVR nie zawiera GeneralSceneDescription.xml');
  const scene = parseMvrScene(strFromU8(x)), gdtf: Record<string, GdtfImport> = {}, taken: string[] = [];
  for (const [name, data] of Object.entries(files)) {
    if (!/\.gdtf$/i.test(name)) continue;
    try { const g = gdtfFromZip(data, { file: name.split('/').pop()!, taken }); taken.push(g.device.key); gdtf[name.split('/').pop()!] = g; }
    catch (e) { scene.problems.push(`${name}: ${(e as Error).message}`); }
  }
  return { ...scene, gdtf };
}

/** Definicja projektu pasująca do pliku GDTF oprawy (po nazwie pliku albo FixtureTypeID). */
export function definitionForSpec(p: Project, spec: string, fixtureTypeId?: string): Id | undefined {
  for (const [defId, def] of Object.entries(p.definitions)) {
    const g = gdtfOf(def.revisions[String(def.latestRevision)]);
    if (g && ((spec && g.file === spec) || (fixtureTypeId && g.fixtureTypeId === fixtureTypeId))) return defId;
  }
  return undefined;
}

export interface MvrApplyPlan { update: { instId: Id; f: MvrFixture }[]; create: { f: MvrFixture; defId?: Id; catalogKey?: string }[]; missing: MvrFixture[] }

/** Dopasowanie opraw do projektu: UUID z eksportu StageWire → aktualizacja; inaczej nowa instancja, jeśli znamy definicję. */
export function planMvrImport(p: Project, scene: MvrScene, catalogKeyForSpec: (spec: string) => string | undefined = () => undefined): MvrApplyPlan {
  const byUuid = new Map(Object.keys(p.equipment).map((id) => [fixtureUuid(p, id), id]));
  const plan: MvrApplyPlan = { update: [], create: [], missing: [] };
  for (const f of scene.fixtures) {
    const inst = byUuid.get(f.uuid);
    if (inst) { plan.update.push({ instId: inst, f }); continue; }
    const defId = definitionForSpec(p, f.gdtfSpec, scene.gdtf[f.gdtfSpec]?.device.ext?.gdtf ? (scene.gdtf[f.gdtfSpec].device.ext!.gdtf as { fixtureTypeId: string }).fixtureTypeId : undefined);
    const catalogKey = defId ? undefined : catalogKeyForSpec(f.gdtfSpec);
    if (defId || catalogKey) plan.create.push({ f, ...(defId ? { defId } : {}), ...(catalogKey ? { catalogKey } : {}) }); else plan.missing.push(f);
  }
  return plan;
}

/**
 * Zastosowanie importu w jednej transakcji: położenie (względem początku sali docelowej i rzędnej jej piętra), obrót i adres DMX.
 * `addInstance(d, f)` tworzy instancję dla pozycji „create” (z definicji projektu albo z katalogu) i zwraca jej ID.
 */
export function applyMvrImport(plan: MvrApplyPlan, spaceId: Id, addInstance: (d: Project, c: MvrApplyPlan['create'][number]) => Id): Mutator {
  return (d) => {
    const p = d as Project, sp = p.spaces?.[spaceId] as { floorId?: Id } | undefined;
    if (!sp) throw new CommandError(`Brak sali ${spaceId}`);
    const [ox, oy] = spaceOrigin(p, spaceId), elev = sp.floorId ? p.floors?.[sp.floorId]?.elevationMm ?? 0 : 0;
    const put = (instId: Id, f: MvrFixture) => {
      const inst = p.equipment[instId] as { mount?: unknown; din?: unknown; dmx?: unknown };
      if (!inst.mount && !inst.din) {
        const k = placementKey(instId), cur = (p.placements ??= {})[k] as { spaceId: Id; locked?: boolean } | undefined;
        const tgt = cur?.spaceId ?? spaceId, [tx, ty] = spaceOrigin(p, tgt), tf = (p.spaces?.[tgt] as { floorId?: Id }).floorId, te = tf ? p.floors?.[tf]?.elevationMm ?? 0 : 0;
        if (!cur?.locked) p.placements![k] = { spaceId: tgt, targetKind: 'equipment', targetId: instId, position: { x: Math.round(f.x - (cur ? tx : ox)), y: Math.round(f.y - (cur ? ty : oy)), z: Math.round(f.z - (cur ? te : elev)) }, rotationDeg: Math.round(f.deg * 10) / 10 };
      }
      if (f.address) inst.dmx = { universe: f.address.universe, address: f.address.address, ...(f.gdtfMode ? { mode: f.gdtfMode } : {}) };
    };
    for (const u of plan.update) put(u.instId, u.f);
    for (const c of plan.create) put(addInstance(p, c), c.f);
  };
}

export const unsupportedText = (s: Pick<MvrScene, 'unsupported'>) => s.unsupported.map((u) => `${u.name} ×${u.count}`).join(', ');
export type { XmlEl };
