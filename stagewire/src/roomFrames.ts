// Ramki pięter i sal na schemacie blokowym (ADR-067): sala obejmuje bloki, których lokalizacja to ta sala; piętro obejmuje swoje sale.
// Ramki liczone są z położenia bloków (jak ramki grup), więc ręczne przesunięcie bloku może je „rozjechać”: roomFrameIssues to wykrywa.
import type { Project, Id } from './types.ts';
import { nodeSize, hiddenOnDiagram, type DiagramView, type Prim } from './render/drawlist.ts';
import { locationOf, roomFramesOn, floorNo } from './location.ts';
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

interface Layout { rooms: Map<Id, { box: Box; members: Id[] }>; floors: Map<Id, Box> }
function layout(p: Project, v: DiagramView): Layout {
  const members = new Map<Id, Id[]>();
  for (const n of visibleNodes(p, v)) { const l = locationOf(p, n); if (l) (members.get(l.spaceId) ?? members.set(l.spaceId, []).get(l.spaceId)!).push(n); }
  const rooms = new Map<Id, { box: Box; members: Id[] }>();
  for (const [sid, ms] of members) { const b = union(ms.map((n) => nodeBox(p, v, n))); rooms.set(sid, { box: [b[0] - ROOM_PAD, b[1] - ROOM_TOP, b[2] + ROOM_PAD, b[3] + ROOM_PAD], members: ms }); }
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
    out.push({ t: 'text', id: `ff:${fid}`, x: b[0] + 8, y: b[1] + 17, s: `P${floorNo(p, fid)} · ${p.floors![fid].name}`, size: 15, color: FLOOR_COLOR });
  }
  for (const [sid, r] of rooms) {
    out.push(rect(`rf:${sid}`, r.box, ROOM_COLOR, ROOM_COLOR + '10', 1.5, [6, 3]));
    out.push({ t: 'text', id: `rf:${sid}`, x: r.box[0] + 8, y: r.box[1] + 15, s: String((p.spaces?.[sid] as any)?.name ?? sid), size: 13, color: ROOM_COLOR });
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
