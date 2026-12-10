// Rewizje projektu (#22): porównanie dwóch stanów projektu po stabilnych ID, raport zmian dla ekipy (tekst, CSV, PDF).
// Nie mylić z rewizją definicji urządzenia. Oba projekty są najpierw migrowane do bieżącej wersji formatu.
import { PDFDocument } from 'pdf-lib';
import type { Project, Id, Connection, Cable } from './types.ts';
import { migrateProject } from './migrations.ts';
import { CURRENT_FORMAT } from './format.ts';
import { locationLabel } from './location.ts';
import { pdfTextKit, PT_PER_MM as PT } from './render/pdfText.ts';

export type DiffCategory = 'urządzenia' | 'połączenia' | 'kable' | 'trasy' | 'definicje' | 'racki' | 'szafy' | 'sale' | 'piętra' | 'lokalizacje';
export const DIFF_CATEGORIES: DiffCategory[] = ['urządzenia', 'lokalizacje', 'połączenia', 'kable', 'trasy', 'racki', 'szafy', 'definicje', 'sale', 'piętra'];
export type ChangeKind = 'dodane' | 'usunięte' | 'zmienione';
export interface Change { category: DiffCategory; kind: ChangeKind; id: Id; name: string; details: string[] }
export interface ProjectDiff { changes: Change[]; fromFormat: [string, string]; migrated: string[]; names: [string, string] }

/** Projekt z pliku JSON w dowolnej obsługiwanej wersji formatu → bieżąca wersja (kopia). */
export function toCurrent(json: unknown): { project: Project; from: string; applied: string[] } {
  const r = migrateProject(JSON.parse(JSON.stringify(json)));
  return { project: r.json as Project, from: r.from, applied: r.applied };
}

const rev = (p: Project, id: Id) => { const i = p.equipment[id]; return i ? p.definitions[i.definitionId]?.revisions[String(i.definitionRevision)] : undefined; };
const model = (p: Project, id: Id) => { const r = rev(p, id); return r ? `${r.manufacturer} ${r.model}` : '?'; };
const modelOf = (p: Project, i: { definitionId: Id; definitionRevision: number }) => { const r = p.definitions[i.definitionId]?.revisions[String(i.definitionRevision)]; return r ? `${r.manufacturer} ${r.model}` : i.definitionId; };
const devName = (p: Project, id: Id) => p.equipment[id]?.name ?? p.cabinets?.[id]?.name ?? p.racks?.[id]?.name ?? id;
function portLabel(p: Project, ref: { instanceId: Id; portId: Id }): string {
  const inst = p.equipment[ref.instanceId]; if (!inst) return ref.portId;
  return inst.portOverrides?.[ref.portId]?.label ?? rev(p, ref.instanceId)?.ports[ref.portId]?.label ?? ref.portId;
}
/** „Urządzenie:Port → Urządzenie:Port”. */
export const connLabel = (p: Project, c: Connection) => `${devName(p, c.from.instanceId)}:${portLabel(p, c.from)} → ${devName(p, c.to.instanceId)}:${portLabel(p, c.to)}`;
const regName = (p: Project, k: string | undefined) => (k ? (p.registries[k]?.name as string | undefined) ?? k : '—');
const m = (mm: number | undefined) => (mm === undefined ? '—' : `${String(Math.round(mm / 100) / 10).replace('.', ',')} m`);
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const fmtMount = (p: Project, mt: any) => (mt ? `${devName(p, mt.rackId)} U${mt.uStart} ${mt.face === 'rear' ? 'tył' : 'przód'}` : 'poza rackiem');

function diffMaps<T>(cat: DiffCategory, a: Record<Id, T> | undefined, b: Record<Id, T> | undefined, name: (side: 'a' | 'b', id: Id, v: T) => string, fields: (x: T, y: T) => string[], out: Change[]) {
  const A = a ?? {}, B = b ?? {};
  for (const id of Object.keys(B)) if (!(id in A)) out.push({ category: cat, kind: 'dodane', id, name: name('b', id, B[id]), details: [] });
  for (const id of Object.keys(A)) if (!(id in B)) out.push({ category: cat, kind: 'usunięte', id, name: name('a', id, A[id]), details: [] });
  for (const id of Object.keys(A)) if (id in B && !same(A[id], B[id])) {
    const d = fields(A[id], B[id]);
    out.push({ category: cat, kind: 'zmienione', id, name: name('b', id, B[id]), details: d.length ? d : ['inne właściwości'] });
  }
}
const ch = (label: string, x: unknown, y: unknown, f: (v: any) => string = (v) => (v === undefined || v === null || v === '' ? '—' : String(v))) => (same(x, y) ? [] : [`${label}: ${f(x)} → ${f(y)}`]);

/** Porównanie stanu `a` (starszy) ze stanem `b` (nowszy). Obiekty są łączone po ID, więc zmiana nazwy jest zmianą. */
export function diffProjects(aJson: unknown, bJson: unknown): ProjectDiff {
  const A = toCurrent(aJson), B = toCurrent(bJson), a = A.project, b = B.project, out: Change[] = [];
  const side = (s: 'a' | 'b') => (s === 'a' ? a : b);

  diffMaps('urządzenia', a.equipment, b.equipment, (s, id) => `${devName(side(s), id)} (${model(side(s), id)})`, (x, y) => [
    ...ch('nazwa', x.name, y.name),
    ...(x.definitionId !== y.definitionId ? [`model: ${modelOf(a, x)} → ${modelOf(b, y)}`] : ch('rewizja definicji', x.definitionRevision, y.definitionRevision)),
    ...ch('montaż w racku', x.mount, y.mount, (v) => fmtMount(v === x.mount ? a : b, v)),
    ...ch('etykiety portów', x.portOverrides, y.portOverrides, (v) => (v ? `${Object.keys(v).length} zmienionych` : 'brak')),
    ...ch('uwagi', (x as any).notes, (y as any).notes),
    ...ch('status montażu', x.workStatus, y.workStatus), ...ch('ekipa', x.crew, y.crew), ...ch('zwrot', x.returnStatus, y.returnStatus),
  ], out);

  // lokalizacja wynikowa (sala/piętro/obudowa) — także gdy zmieniła się przez przeniesienie racka
  for (const id of Object.keys(b.equipment)) if (id in a.equipment) {
    const la = locationLabel(a, id) ?? 'bez lokalizacji', lb = locationLabel(b, id) ?? 'bez lokalizacji';
    if (la !== lb) out.push({ category: 'lokalizacje', kind: 'zmienione', id, name: devName(b, id), details: [`${la} → ${lb}`] });
  }

  diffMaps<Connection>('połączenia', a.connections, b.connections, (s, _id, c) => connLabel(side(s), c), (x, y) => [
    ...(same(x.from, y.from) && same(x.to, y.to) ? [] : [`było ${connLabel(a, x)}, jest ${connLabel(b, y)}`]),
    ...ch('sygnał', x.signalKey, y.signalKey, (v) => regName(v === x.signalKey ? a : b, v)),
    ...ch('medium', x.medium, y.medium),
    ...ch('kabel', x.cableId ? a.cables[x.cableId]?.number ?? 'bez numeru' : null, y.cableId ? b.cables[y.cableId]?.number ?? 'bez numeru' : null, (v) => (v === null ? 'brak' : String(v))),
  ], out);

  const cableName = (p: Project, id: Id, c: Cable) => { const cn = Object.values(p.connections).find((x) => x.cableId === id); return `${c.number ?? 'bez numeru'}${cn ? ` (${connLabel(p, cn)})` : ''}`; };
  diffMaps<Cable>('kable', a.cables, b.cables, (s, id, c) => cableName(side(s), id, c), (x, y) => [
    ...ch('numer', x.number, y.number),
    ...ch('typ', x.cableTypeKey, y.cableTypeKey, (v) => regName(v === x.cableTypeKey ? a : b, v)),
    ...ch('długość', x.lengthMm, y.lengthMm, m),
    ...ch('z magazynu', (x as any).stockLengthMm, (y as any).stockLengthMm, m),
    ...ch('status montażu', x.workStatus, y.workStatus), ...ch('ekipa', x.crew, y.crew),
  ], out);

  const routes = (p: Project) => Object.fromEntries(Object.entries(p.spaces ?? {}).flatMap(([sid, s]: [string, any]) => Object.entries(s.cableRoutes ?? {}).map(([rid, r]: [string, any]) => [rid, { ...r, _space: sid }])));
  diffMaps<any>('trasy', routes(a), routes(b), (s, _id, r) => `${r.name} (${side(s).spaces?.[r._space]?.name ?? r._space})`, (x, y) => [
    ...ch('nazwa', x.name, y.name), ...ch('sala', x._space, y._space, (v) => (v === x._space ? a : b).spaces?.[v]?.name ?? v), ...ch('rodzaj', x.kind, y.kind),
    ...ch('przebieg', x.points, y.points, (v) => `${v.length} punktów`), ...ch('zapas', x.slackMm, y.slackMm, m), ...ch('przekrój [mm²]', x.crossSectionMm2, y.crossSectionMm2), ...ch('wypełnienie [%]', x.maxFillPct, y.maxFillPct),
  ], out);

  diffMaps<any>('racki', a.racks, b.racks, (_s, _id, r) => r.name, (x, y) => [...ch('nazwa', x.name, y.name), ...ch('wysokość [U]', x.units, y.units), ...ch('głębokość [mm]', x.depthMm, y.depthMm), ...ch('akcesoria', x.accessories, y.accessories, (v) => (v ? `${v.length} pozycji` : 'brak')), ...ch('uwagi', x.notes, y.notes)], out);
  diffMaps<any>('szafy', a.cabinets, b.cabinets, (_s, _id, c) => c.name, (x, y) => [...ch('nazwa', x.name, y.name), ...ch('montaż w racku', x.mount, y.mount, (v) => fmtMount(v === x.mount ? a : b, v))], out);
  diffMaps<any>('definicje', a.definitions, b.definitions, (_s, _id, d) => { const r = d.revisions[String(d.latestRevision)]; return r ? `${r.manufacturer} ${r.model}` : '?'; }, (x, y) => {
    const added = Object.keys(y.revisions).filter((k) => !(k in x.revisions)), changed = Object.keys(x.revisions).filter((k) => k in y.revisions && !same(x.revisions[k], y.revisions[k]));
    return [...(added.length ? [`nowe rewizje: ${added.join(', ')}`] : []), ...(changed.length ? [`zmienione rewizje: ${changed.join(', ')}`] : [])];
  }, out);
  diffMaps<any>('sale', a.spaces, b.spaces, (_s, _id, s) => s.name, (x, y) => [...ch('nazwa', x.name, y.name), ...ch('piętro', x.floorId, y.floorId, (v) => (v === x.floorId ? a : b).floors?.[v]?.name ?? '—'), ...ch('obrys', x.boundary, y.boundary, (v) => (v ? 'jest' : 'brak'))], out);
  diffMaps<any>('piętra', a.floors, b.floors, (_s, _id, f) => f.name, (x, y) => [...ch('nazwa', x.name, y.name), ...ch('poziom', x.elevationMm, y.elevationMm, m)], out);

  // trasy siedzą w salach: nie zgłaszaj sali jako „zmienionej” tylko z powodu tras
  const routeOnly = (c: Change) => c.category === 'sale' && c.kind === 'zmienione' && c.details.length === 1 && c.details[0] === 'inne właściwości'
    && same({ ...(a.spaces as any)[c.id], cableRoutes: undefined }, { ...(b.spaces as any)[c.id], cableRoutes: undefined });
  const order = (c: Change) => DIFF_CATEGORIES.indexOf(c.category) * 10 + ['usunięte', 'zmienione', 'dodane'].indexOf(c.kind);
  const changes = out.filter((c) => !routeOnly(c)).sort((x, y) => order(x) - order(y) || x.name.localeCompare(y.name, 'pl'));
  return { changes, fromFormat: [A.from, B.from], migrated: [...A.applied, ...B.applied], names: [a.name ?? 'Projekt A', b.name ?? 'Projekt B'] };
}

export const NO_CHANGES = 'Brak zmian między projektami.';
/** Podsumowanie liczb: „urządzenia: +2 −1 ~3”. */
export function diffSummary(d: ProjectDiff): string {
  if (!d.changes.length) return NO_CHANGES;
  return DIFF_CATEGORIES.map((c) => {
    const x = d.changes.filter((y) => y.category === c); if (!x.length) return '';
    const n = (k: ChangeKind) => x.filter((y) => y.kind === k).length;
    return `${c}: ${[n('dodane') ? `+${n('dodane')}` : '', n('usunięte') ? `−${n('usunięte')}` : '', n('zmienione') ? `~${n('zmienione')}` : ''].filter(Boolean).join(' ')}`;
  }).filter(Boolean).join(', ');
}
export function diffText(d: ProjectDiff): string {
  if (!d.changes.length) return NO_CHANGES;
  const sign: Record<ChangeKind, string> = { dodane: '+', usunięte: '−', zmienione: '~' };
  return [diffSummary(d), '', ...d.changes.map((c) => `${sign[c.kind]} [${c.category}] ${c.name}${c.details.length ? '\n    ' + c.details.join('\n    ') : ''}`)].join('\n');
}
export function diffCsv(d: ProjectDiff): string {
  const cell = (v: string) => (/[;"\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  return '﻿' + ['Kategoria;Zmiana;Obiekt;Szczegóły;ID', ...d.changes.map((c) => [c.category, c.kind, c.name, c.details.join('; '), c.id].map(cell).join(';'))].join('\r\n') + '\r\n';
}

/** Raport zmian PDF (A4 pionowo): nagłówek z nazwami i podsumowaniem, potem lista zmian według kategorii. */
export async function diffPdf(d: ProjectDiff, o: { fonts: { latin: Uint8Array; latinExt: Uint8Array }; title?: string; date?: string }): Promise<{ bytes: Uint8Array; pages: number }> {
  const doc = await PDFDocument.create(); doc.setTitle(o.title ?? 'Raport zmian');
  const { text, fit, rgb } = await pdfTextKit(doc, o.fonts);
  const W = 210, H = 297, M = 14, grey = rgb(0.45, 0.45, 0.45), col: Record<ChangeKind, ReturnType<typeof rgb>> = { dodane: rgb(0, 0.5, 0.2), usunięte: rgb(0.75, 0.1, 0.1), zmienione: rgb(0.7, 0.45, 0) };
  let page = doc.addPage([W * PT, H * PT]), y = H - M - 4;
  const need = (mm: number) => { if (y - mm < M) { page = doc.addPage([W * PT, H * PT]); y = H - M - 4; } };
  text(page, o.title ?? 'Raport zmian w projekcie', M, y, 16); y -= 7;
  text(page, fit(`${d.names[0]} → ${d.names[1]}${o.date ? ' · ' + o.date : ''} · format ${CURRENT_FORMAT}${d.migrated.length ? ` (po migracji: ${d.migrated.join(', ')})` : ''}`, W - 2 * M, 8), M, y, 8, grey); y -= 6;
  text(page, fit(diffSummary(d), W - 2 * M, 10), M, y, 10); y -= 9;
  let cat = '';
  for (const c of d.changes) {
    if (c.category !== cat) { need(12); cat = c.category; y -= 2; text(page, cat.toUpperCase(), M, y, 9, grey); y -= 5.5; }
    need(5 + c.details.length * 4);
    text(page, c.kind, M, y, 8, col[c.kind]); text(page, fit(c.name, W - 2 * M - 22, 9), M + 22, y, 9); y -= 4.6;
    for (const det of c.details) { text(page, fit(det, W - 2 * M - 26, 8), M + 26, y, 8, grey); y -= 4; }
  }
  if (!d.changes.length) text(page, NO_CHANGES, M, y, 11);
  return { bytes: await doc.save(), pages: doc.getPageCount() };
}
