// Ramki pięter i sal na schemacie blokowym (ADR-067): sala obejmuje bloki, których lokalizacja to ta sala; piętro obejmuje swoje sale.
// Ramki liczone są z położenia bloków (jak ramki grup), więc ręczne przesunięcie bloku może je „rozjechać”: roomFrameIssues to wykrywa.
import type { Project, Id } from './types.ts';
import { nodeSize, hiddenOnDiagram, fitText, type DiagramView, type Prim } from './render/drawlist.ts';
import { locationOf, roomFramesOn, floorTag, assignCmd } from './location.ts';
import { setNodePositions } from './layout.ts';
import type { Mutator } from './store.ts';
import { floorsOf } from './floors.ts';

export { locationLabel, roomFramesOn, setRoomFrames } from './location.ts';

type Box = [number, number, number, number]; // x0, y0, x1, y1
const ROOM_PAD = 18, ROOM_TOP = 22, FLOOR_PAD = 14, FLOOR_TOP = 24;
export const ROOM_COLOR = '#64B5F6', FLOOR_COLOR = '#B0B0B0';

/** Bloki widoczne na schemacie: urządzenia (bez ukrytego osprzętu) i szafy pokazane jako blok. */
export function visibleNodes(p: Project, v: DiagramView): Id[] {
  return Object.keys(v.nodes).filter((n) => (p.equipment[n] ? !hiddenOnDiagram(p, n) : !!(p.cabinets?.[n] as any)?.asBlock));
}
const nodeBox = (p: Project, v: DiagramView, n: Id): Box => { const q = v.nodes[n], [w, h] = nodeSize(p, n); return [q.x, q.y, q.x + w, q.y + h]; };
const union = (bs: Box[]): Box => bs.reduce((a, b) => [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])]);
const hits = (a: Box, b: Box) => a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3];

interface Layout { rooms: Map<Id, { box: Box; members: Id[]; note?: string }>; floors: Map<Id, Box> }
const EMPTY_W = 190, EMPTY_H = 64, EMPTY_GAP = 40;
/** Racki i szafy (niepokazane jako blok) w salach, które nie mają żadnego bloku na schemacie: sala bez bloków dostaje pustą ramkę z ich listą. */
function enclosuresOnly(p: Project, rooms: Map<Id, unknown>): Map<Id, string[]> {
  const out = new Map<Id, string[]>(), add = (sid: Id, s: string) => (out.get(sid) ?? out.set(sid, []).get(sid)!).push(s);
  const used = new Set(Object.values<any>(p.equipment).map((e) => e?.mount?.rackId).filter(Boolean));
  for (const c of Object.values<any>(p.cabinets ?? {})) if (c?.mount?.rackId) used.add(c.mount.rackId);
  for (const [rid, r] of Object.entries<any>(p.racks ?? {})) { const l = locationOf(p, rid); if (l && !rooms.has(l.spaceId)) add(l.spaceId, `rack ${r.name ?? rid}${used.has(rid) ? '' : ' (pusty)'}`); }
  for (const [cid, c] of Object.entries<any>(p.cabinets ?? {})) { if (c?.asBlock) continue; const l = locationOf(p, cid); if (l && !rooms.has(l.spaceId)) add(l.spaceId, `szafa ${c.name ?? cid}`); }
  return out;
}
function layout(p: Project, v: DiagramView): Layout {
  const members = new Map<Id, Id[]>();
  for (const n of visibleNodes(p, v)) { const l = locationOf(p, n); if (l) (members.get(l.spaceId) ?? members.set(l.spaceId, []).get(l.spaceId)!).push(n); }
  const rooms: Layout['rooms'] = new Map();
  for (const [sid, ms] of members) { const b = union(ms.map((n) => nodeBox(p, v, n))); rooms.set(sid, { box: [b[0] - ROOM_PAD, b[1] - ROOM_TOP, b[2] + ROOM_PAD, b[3] + ROOM_PAD], members: ms }); }
  // sale bez bloków, ale z rackiem lub szafą: pusta ramka na prawo od sal swojego piętra (piętro bez innych sal: pod całym schematem)
  const extra = enclosuresOnly(p, rooms), fl = (sid: Id) => { const f = (p.spaces?.[sid] as any)?.floorId; return f && p.floors?.[f] ? f as Id : undefined; };
  if (extra.size) {
    const taken: Box[] = [...[...rooms.values()].map((r) => r.box), ...visibleNodes(p, v).map((n) => nodeBox(p, v, n))];
    let below = taken.length ? union(taken)[3] + FLOOR_PAD + FLOOR_TOP + 60 : 0; const left = taken.length ? union(taken)[0] : 0;
    const order = [...floorsOf(p).map(([fid]) => fid as Id | undefined), undefined];
    for (const fid of order) {
      const sids = [...extra.keys()].filter((sid) => fl(sid) === fid).sort((a, b) => String((p.spaces?.[a] as any)?.name ?? a).localeCompare(String((p.spaces?.[b] as any)?.name ?? b), 'pl', { numeric: true }));
      if (!sids.length) continue;
      const same = fid ? [...rooms].filter(([sid, r]) => fl(sid) === fid && r.members.length).map(([, r]) => r.box) : [];
      let x: number, y: number;
      if (same.length) { const b = union(same); x = b[2] + EMPTY_GAP; y = b[1]; } else { x = left; y = below; below += EMPTY_H + FLOOR_PAD + FLOOR_TOP + 60; }
      for (const sid of sids) {
        let b: Box = [x, y, x + EMPTY_W, y + EMPTY_H];
        for (let i = 0; i < 200 && taken.some((o) => hits(o, [b[0] - FLOOR_PAD, b[1] - FLOOR_TOP, b[2] + FLOOR_PAD, b[3] + FLOOR_PAD])); i++) b = [b[0] + EMPTY_W + EMPTY_GAP, b[1], b[2] + EMPTY_W + EMPTY_GAP, b[3]];
        rooms.set(sid, { box: b, members: [], note: extra.get(sid)!.join(', ') }); taken.push(b); x = b[2] + EMPTY_GAP;
      }
    }
  }
  const floors = new Map<Id, Box>();
  for (const [fid] of floorsOf(p)) {
    const rs = [...rooms].filter(([sid]) => (p.spaces?.[sid] as any)?.floorId === fid).map(([, r]) => r.box); if (!rs.length) continue;
    const b = union(rs); floors.set(fid, [b[0] - FLOOR_PAD, b[1] - FLOOR_TOP, b[2] + FLOOR_PAD, b[3] + FLOOR_PAD]);
  }
  return { rooms, floors };
}
const rect = (id: string, b: Box, stroke: string, fill: string, lw: number, dash?: number[]): Prim =>
  ({ t: 'rect', id, x: (b[0] + b[2]) / 2, y: (b[1] + b[3]) / 2, w: b[2] - b[0], h: b[3] - b[1], rot: 0, fill, stroke, lw, ...(dash ? { dash } : {}) });

/** Prymitywy ramek (pod blokami i kablami): piętra linią ciągłą, sale przerywaną; czytelne także w czerni i bieli. */
export function roomFrames(p: Project, v: DiagramView): Prim[] {
  if (!roomFramesOn(p)) return [];
  const { rooms, floors } = layout(p, v), out: Prim[] = [];
  for (const [fid, b] of floors) {
    out.push(rect(`ff:${fid}`, b, FLOOR_COLOR, '#FFFFFF08', 2.5));
    out.push({ t: 'text', id: `ff:${fid}`, x: b[0] + 8, y: b[1] + 17, s: [floorTag(p, fid), p.floors![fid].name].filter(Boolean).join(' · '), size: 15, color: FLOOR_COLOR });
  }
  for (const [sid, r] of rooms) {
    out.push(rect(`rf:${sid}`, r.box, ROOM_COLOR, ROOM_COLOR + '10', 1.5, [6, 3]));
    out.push({ t: 'text', id: `rf:${sid}`, x: r.box[0] + 8, y: r.box[1] + 15, s: String((p.spaces?.[sid] as any)?.name ?? sid), size: 13, color: ROOM_COLOR });
    if (r.note) out.push({ t: 'text', id: `rf:${sid}`, x: r.box[0] + 8, y: r.box[1] + 38, s: fitText(r.note, r.box[2] - r.box[0] - 16, 11), size: 11, color: ROOM_COLOR });
  }
  return out;
}

export interface RoomFrameIssue { kind: 'foreign-node' | 'overlap'; spaceId: Id; otherId: Id }
/** Ramka sali, która obejmuje cudzy blok, albo ramki sal z różnych pięter nachodzące na siebie (po ręcznym przesuwaniu). */
export function roomFrameIssues(p: Project, v: DiagramView): RoomFrameIssue[] {
  if (!roomFramesOn(p)) return [];
  const { rooms } = layout(p, v), out: RoomFrameIssue[] = [], nodes = visibleNodes(p, v);
  for (const [sid, r] of rooms) for (const n of nodes) if (!r.members.includes(n) && hits(r.box, nodeBox(p, v, n))) out.push({ kind: 'foreign-node', spaceId: sid, otherId: n });
  const list = [...rooms], fl = (sid: Id) => (p.spaces?.[sid] as any)?.floorId;
  for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) if (fl(list[i][0]) !== fl(list[j][0]) && hits(list[i][1].box, list[j][1].box)) out.push({ kind: 'overlap', spaceId: list[i][0], otherId: list[j][0] });
  return out;
}

/** Pasy układu automatycznego przy włączonych ramkach: piętra wg kolejności, w piętrze sale wg nazwy, potem sale bez piętra. `gap` = odstęp przed pasem. */
export function roomLanes(p: Project, nodes: Id[]): { ids: Id[]; floorStart: boolean }[] {
  const by = new Map<Id, Id[]>();
  for (const n of nodes) { const l = locationOf(p, n); if (l) (by.get(l.spaceId) ?? by.set(l.spaceId, []).get(l.spaceId)!).push(n); }
  const name = (sid: Id) => String((p.spaces?.[sid] as any)?.name ?? sid), byName = (a: Id, b: Id) => name(a).localeCompare(name(b), 'pl', { numeric: true }) || a.localeCompare(b);
  const out: { ids: Id[]; floorStart: boolean }[] = [];
  const push = (sids: Id[]) => sids.sort(byName).forEach((sid, i) => out.push({ ids: by.get(sid)!, floorStart: i === 0 }));
  for (const [fid] of floorsOf(p)) push([...by.keys()].filter((sid) => (p.spaces?.[sid] as any)?.floorId === fid));
  push([...by.keys()].filter((sid) => !(p.spaces?.[sid] as any)?.floorId || !p.floors?.[(p.spaces?.[sid] as any).floorId]));
  return out;
}

/**
 * Nowe położenie bloków przenoszonych do sali: na prawo od ramki sali (odstęp 60), na wysokości jej pierwszego wiersza;
 * sala bez bloków: obok sal swojego piętra, a gdy piętro nie ma ramki, pod najniższą ramką lub blokiem. Wzajemny układ przenoszonych bloków zostaje; miejsce przesuwa się w prawo, dopóki koliduje z cudzą ramką lub blokiem.
 */
export function placeBesideRoom(p: Project, v: DiagramView, ids: Id[], spaceId: Id): Record<Id, { x: number; y: number }> {
  const moved = ids.filter((id) => v.nodes[id]); if (!moved.length) return {};
  const rest: DiagramView = { nodes: Object.fromEntries(Object.entries(v.nodes).filter(([k]) => !moved.includes(k))) };
  const { rooms, floors } = layout(p, rest), target = rooms.get(spaceId);
  const set = union(moved.map((n) => nodeBox(p, v, n))), sw = set[2] - set[0], sh = set[3] - set[1];
  const others = visibleNodes(p, rest).filter((n) => !target?.members.includes(n)).map((n) => nodeBox(p, rest, n));
  const tf = (p.spaces?.[spaceId] as any)?.floorId as Id | undefined, ownFloor = tf ? floors.get(tf) : undefined;
  // przeszkody: cudze sale, cudze bloki i ramki innych pięter (żeby sala z jednego piętra nie lądowała w ramce drugiego)
  const obstacles = [...[...rooms].filter(([sid]) => sid !== spaceId).map(([, r]) => r.box), ...others, ...[...floors].filter(([fid]) => fid !== tf).map(([, b]) => b)];
  let x: number, y: number;
  if (target) { x = target.box[2] + 60 + ROOM_PAD; y = target.box[1] + ROOM_TOP; }
  else if (ownFloor) { x = ownFloor[2] - FLOOR_PAD + 60 + ROOM_PAD; y = ownFloor[1] + FLOOR_TOP + ROOM_TOP; } // sala bez bloków na piętrze, które ma już sale: obok nich
  else {
    const all = [...[...rooms.values()].map((r) => r.box), ...floors.values(), ...others];
    if (all.length) { const b = union(all); x = b[0] + FLOOR_PAD + ROOM_PAD; y = b[3] + 90 + FLOOR_TOP + ROOM_TOP; } else { x = 0; y = 0; }
  }
  const M = ROOM_PAD + FLOOR_TOP;
  for (let i = 0; i < 200 && obstacles.some((o) => hits(o, [x - M, y - M, x + sw + M, y + sh + M])); i++) x += sw + 60;
  return Object.fromEntries(moved.map((n) => [n, { x: Math.round(x + v.nodes[n].x - set[0]), y: Math.round(y + v.nodes[n].y - set[1]) }]));
}

/** „Przenieś do sali…”: przypisanie i nowe położenie bloków w jednym kroku cofania. */
export function moveToRoom(ids: Id[], spaceId: Id | null, positions: Record<Id, { x: number; y: number }>): Mutator {
  return (d) => { assignCmd.assign(ids, spaceId)(d); if (Object.keys(positions).length) setNodePositions(positions)(d); };
}

/** Bloki leżące w całości w prostokącie (zaznaczanie ramką na schemacie); rogi w dowolnej kolejności. Ukryty osprzęt jest pomijany. */
export function nodesInRect(p: Project, v: DiagramView, r: { x0: number; y0: number; x1: number; y1: number }): Id[] {
  const x0 = Math.min(r.x0, r.x1), x1 = Math.max(r.x0, r.x1), y0 = Math.min(r.y0, r.y1), y1 = Math.max(r.y0, r.y1);
  return visibleNodes(p, v).filter((n) => { const b = nodeBox(p, v, n); return b[0] >= x0 && b[1] >= y0 && b[2] <= x1 && b[3] <= y1; });
}
