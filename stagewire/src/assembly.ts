// Dokumentacja montażowa (#23): status prac przy kablach i urządzeniach, ekipa, filtry (sala, piętro, strefa, ekipa)
// oraz raporty: karty kabli, karty urządzeń, patchlista, packlista, demontaż i zwrot. Każdy raport jako wiersze tabeli → CSV i PDF.
// Status nie zastępuje walidacji: wiersz zawsze niesie uwagi walidacji obiektu, także gdy status to „przetestowany”.
import { PDFDocument } from 'pdf-lib';
import type { Project, Id, Issue } from './types.ts';
import { CommandError, type Mutator } from './store.ts';
import { locationOf, locationLabel } from './location.ts';
import { groupsOf } from './groups.ts';
import { patchList, csvCell } from './reports.ts';
import { validate } from './validation.ts';
import { pdfTextKit, PT_PER_MM as PT } from './render/pdfText.ts';

export type WorkStatus = 'prepared' | 'laid' | 'connected' | 'labeled' | 'tested';
export const WORK_STATUS: Record<WorkStatus, string> = { prepared: 'przygotowany', laid: 'ułożony', connected: 'podłączony', labeled: 'oznaczony', tested: 'przetestowany' };
export const WORK_ORDER: WorkStatus[] = ['prepared', 'laid', 'connected', 'labeled', 'tested'];
export type ReturnStatus = 'packed' | 'returned' | 'missing';
export const RETURN_STATUS: Record<ReturnStatus, string> = { packed: 'spakowany', returned: 'zwrócony', missing: 'brakuje' };
/** Pola prac montażowych przy kablu i urządzeniu (format 1.3). */
export interface WorkFields { workStatus?: WorkStatus; crew?: string; returnStatus?: ReturnStatus }

export interface AssemblyFilter { spaceId?: Id; floorId?: Id; groupId?: Id; crew?: string }

// ---------- komendy ----------
type Target = { kind: 'equipment' | 'cable'; id: Id };
const objOf = (d: Project, t: Target) => (t.kind === 'equipment' ? d.equipment[t.id] : d.cables[t.id]) as (WorkFields & Record<string, unknown>) | undefined;
export const assemblyCmd = {
  /** Status prac (null = brak). Jedna transakcja dla wielu obiektów. */
  setStatus(targets: Target[], status: WorkStatus | null): Mutator {
    return (d) => {
      if (status !== null && !(status in WORK_STATUS)) throw new CommandError(`Nieznany status ${status}`);
      for (const t of targets) { const o = objOf(d as Project, t); if (!o) throw new CommandError(`Brak obiektu ${t.id}`); if (status) o.workStatus = status; else delete o.workStatus; }
    };
  },
  setCrew(targets: Target[], crew: string | null): Mutator {
    return (d) => {
      const c = crew?.trim();
      if (c && c.length > 60) throw new CommandError('Nazwa ekipy: do 60 znaków');
      for (const t of targets) { const o = objOf(d as Project, t); if (!o) throw new CommandError(`Brak obiektu ${t.id}`); if (c) o.crew = c; else delete o.crew; }
    };
  },
  /** Stan zwrotu urządzenia po evencie. */
  setReturn(ids: Id[], status: ReturnStatus | null): Mutator {
    return (d) => {
      if (status !== null && !(status in RETURN_STATUS)) throw new CommandError(`Nieznany stan zwrotu ${status}`);
      for (const id of ids) { const o = d.equipment[id] as WorkFields | undefined; if (!o) throw new CommandError(`Brak urządzenia ${id}`); if (status) o.returnStatus = status; else delete o.returnStatus; }
    };
  },
};

// ---------- filtry ----------
/** Ekipy użyte w projekcie (do listy wyboru). */
export function crewsOf(p: Project): string[] {
  const s = new Set<string>();
  for (const o of [...Object.values(p.equipment), ...Object.values(p.cables)] as WorkFields[]) if (o.crew) s.add(o.crew);
  return [...s].sort((a, b) => a.localeCompare(b, 'pl'));
}
function deviceMatches(p: Project, id: Id, f: AssemblyFilter, groups: Map<Id, Set<Id>>): boolean {
  if (f.spaceId || f.floorId) { const l = locationOf(p, id); if (f.spaceId && l?.spaceId !== f.spaceId) return false; if (f.floorId && l?.floorId !== f.floorId) return false; }
  if (f.groupId && !groups.get(f.groupId)?.has(id)) return false;
  return true;
}
const groupMap = (p: Project) => new Map(groupsOf(p).map(([gid, g]) => [gid, new Set(g.members)]));
/** Urządzenia spełniające filtr (ekipa: ekipa urządzenia). */
export function filteredDevices(p: Project, f: AssemblyFilter): Id[] {
  const g = groupMap(p);
  return Object.keys(p.equipment).filter((id) => deviceMatches(p, id, f, g) && (!f.crew || (p.equipment[id] as WorkFields).crew === f.crew));
}
/** Połączenia spełniające filtr: sala/piętro/strefa — choć jeden koniec; ekipa — ekipa kabla. */
export function filteredConnections(p: Project, f: AssemblyFilter): Id[] {
  const g = groupMap(p);
  return Object.keys(p.connections).filter((cid) => {
    const c = p.connections[cid];
    if ((f.spaceId || f.floorId || f.groupId) && !deviceMatches(p, c.from.instanceId, f, g) && !deviceMatches(p, c.to.instanceId, f, g)) return false;
    if (f.crew && (!c.cableId || (p.cables[c.cableId] as WorkFields | undefined)?.crew !== f.crew)) return false;
    return true;
  });
}

// ---------- raporty ----------
export type ReportKind = 'cable-cards' | 'device-cards' | 'patch' | 'pack' | 'teardown';
export const REPORTS: Record<ReportKind, string> = { 'cable-cards': 'Karty kabli', 'device-cards': 'Karty urządzeń', patch: 'Patchlista', pack: 'Packlista', teardown: 'Demontaż i zwrot' };
export interface Report { kind: ReportKind; title: string; columns: string[]; rows: string[][]; /** ID obiektu dla wiersza (do edycji statusu w oknie). */ ids: (Target | undefined)[]; notes: string[] }

const m = (mm: number | undefined) => (mm === undefined ? '' : String(Math.round(mm / 100) / 10).replace('.', ','));
const issuesBy = (p: Project) => { const by = new Map<string, Issue[]>(); for (const i of validate(p)) { const a = by.get(i.subject) ?? []; a.push(i); by.set(i.subject, a); } return by; };
const issueText = (list: Issue[] | undefined) => (list?.length ? list.map((i) => `${i.level === 'error' ? 'BŁĄD' : i.level === 'warning' ? 'ostrz.' : 'info'} ${i.ruleId}`).join(', ') : '');
const ws = (o: WorkFields | undefined) => (o?.workStatus ? WORK_STATUS[o.workStatus] : 'bez statusu');
const modelOf = (p: Project, id: Id) => { const i = p.equipment[id], r = i && p.definitions[i.definitionId]?.revisions[String(i.definitionRevision)]; return r ? `${r.manufacturer} ${r.model}` : '?'; };
const where = (p: Project, id: Id) => locationLabel(p, id) ?? '';

export function buildReport(p: Project, kind: ReportKind, f: AssemblyFilter = {}): Report {
  const iss = issuesBy(p), notes: string[] = [];
  if (kind === 'cable-cards' || kind === 'patch') {
    const conns = new Set(filteredConnections(p, f));
    const rows = patchList(p).filter((r) => r.connectionId && conns.has(r.connectionId) && (kind === 'patch' || r.cableId));
    const out: string[][] = [], ids: (Target | undefined)[] = [];
    for (const r of rows) {
      const cid = r.connectionId, c = cid ? p.connections[cid] : undefined, cab = r.cableId ? (p.cables[r.cableId] as WorkFields) : undefined;
      const i = [...(r.cableId ? iss.get(r.cableId) ?? [] : []), ...(cid ? iss.get(cid) ?? [] : [])];
      const reg = (k: string) => (p.registries[k]?.name as string | undefined) ?? k;
      if (kind === 'patch') out.push([r.number, `${r.fromDevice} · ${r.fromPort}`, `${r.toDevice} · ${r.toPort}`, reg(r.signal), r.cableType ? reg(r.cableType) : r.medium, m(r.lengthMm), ws(cab), cab?.crew ?? '', issueText(i)]);
      else out.push([r.number || '(bez numeru)', r.cableType ? reg(r.cableType) : '', m(r.lengthMm), m(r.selectedMm), `${r.fromDevice} · ${r.fromPort}`, c ? where(p, c.from.instanceId) : '', `${r.toDevice} · ${r.toPort}`, c ? where(p, c.to.instanceId) : '', ws(cab), cab?.crew ?? '', issueText(i)]);
      ids.push(r.cableId ? { kind: 'cable', id: r.cableId } : undefined);
    }
    return kind === 'patch'
      ? { kind, title: REPORTS.patch, columns: ['Kabel', 'Z', 'Do', 'Sygnał', 'Kabel / medium', 'Długość [m]', 'Status', 'Ekipa', 'Uwagi walidacji'], rows: out, ids, notes }
      : { kind, title: REPORTS['cable-cards'], columns: ['Numer', 'Typ', 'Długość [m]', 'Dobrana [m]', 'Koniec A', 'Lokalizacja A', 'Koniec B', 'Lokalizacja B', 'Status', 'Ekipa', 'Uwagi walidacji'], rows: out, ids, notes };
  }
  const devs = filteredDevices(p, f).sort((a, b) => p.equipment[a].name.localeCompare(p.equipment[b].name, 'pl'));
  if (kind === 'device-cards') {
    const used = new Map<Id, number>(); for (const c of Object.values(p.connections)) for (const e of [c.from, c.to]) used.set(e.instanceId, (used.get(e.instanceId) ?? 0) + 1);
    return { kind, title: REPORTS['device-cards'], columns: ['Nazwa', 'Model', 'Lokalizacja', 'Montaż', 'Połączeń', 'Status', 'Ekipa', 'Uwagi walidacji'],
      rows: devs.map((id) => { const e = p.equipment[id], mt = e.mount; return [e.name, modelOf(p, id), where(p, id), mt ? `${(p.racks?.[mt.rackId] as any)?.name ?? mt.rackId} U${mt.uStart}` : e.din ? 'szafa DIN' : '', String(used.get(id) ?? 0), ws(e as WorkFields), (e as WorkFields).crew ?? '', issueText(iss.get(id))]; }),
      ids: devs.map((id) => ({ kind: 'equipment' as const, id })), notes };
  }
  if (kind === 'pack') {
    const byModel = new Map<string, number>(); for (const id of devs) byModel.set(modelOf(p, id), (byModel.get(modelOf(p, id)) ?? 0) + 1);
    const rows: string[][] = [...byModel].sort((a, b) => a[0].localeCompare(b[0], 'pl')).map(([k, n]) => ['urządzenie', k, '', String(n)]);
    const byCable = new Map<string, number>(); let noLen = 0;
    for (const cid of filteredConnections(p, f)) {
      const c = p.connections[cid]; if (!c.cableId || !p.cables[c.cableId]) continue; const cab = p.cables[c.cableId];
      const len = cab.stockLengthMm ?? cab.lengthMm; if (len === undefined) noLen++;
      const k = `${(p.registries[cab.cableTypeKey]?.name as string | undefined) ?? cab.cableTypeKey}\u0000${len === undefined ? 'nieznana' : m(len)}`; byCable.set(k, (byCable.get(k) ?? 0) + 1);
    }
    for (const [k, n] of [...byCable].sort((a, b) => a[0].localeCompare(b[0], 'pl', { numeric: true }))) { const [t, l] = k.split('\u0000'); rows.push(['kabel', t, l, String(n)]); }
    if (noLen) notes.push(`Kable bez długości: ${noLen} (policz długości albo przypisz z magazynu przed pakowaniem).`);
    return { kind, title: REPORTS.pack, columns: ['Rodzaj', 'Typ / model', 'Długość [m]', 'Ilość'], rows, ids: rows.map(() => undefined), notes };
  }
  // demontaż i zwrot: brakujące najpierw, potem niezwrócone, spakowane, zwrócone
  const rank = (e: WorkFields) => (e.returnStatus === 'missing' ? 0 : !e.returnStatus ? 1 : e.returnStatus === 'packed' ? 2 : 3);
  const sorted = [...devs].sort((a, b) => rank(p.equipment[a] as WorkFields) - rank(p.equipment[b] as WorkFields));
  const missing = sorted.filter((id) => (p.equipment[id] as WorkFields).returnStatus === 'missing').length, open = sorted.filter((id) => !(p.equipment[id] as WorkFields).returnStatus).length;
  notes.push(missing ? `Brakujące urządzenia: ${missing}.` : 'Brak urządzeń oznaczonych jako brakujące.', open ? `Bez potwierdzenia zwrotu: ${open}.` : 'Wszystkie urządzenia mają stan zwrotu.');
  return { kind, title: REPORTS.teardown, columns: ['Stan zwrotu', 'Nazwa', 'Model', 'Lokalizacja', 'Ekipa'],
    rows: sorted.map((id) => { const e = p.equipment[id] as WorkFields & { name: string }; return [e.returnStatus ? RETURN_STATUS[e.returnStatus] : 'niezwrócony', e.name, modelOf(p, id), where(p, id), e.crew ?? '']; }),
    ids: sorted.map((id) => ({ kind: 'equipment' as const, id })), notes };
}

export function filterLabel(p: Project, f: AssemblyFilter): string {
  const parts = [f.floorId ? `piętro ${p.floors?.[f.floorId]?.name ?? f.floorId}` : '', f.spaceId ? `sala ${(p.spaces?.[f.spaceId] as any)?.name ?? f.spaceId}` : '', f.groupId ? `strefa ${groupsOf(p).find(([g]) => g === f.groupId)?.[1].name ?? f.groupId}` : '', f.crew ? `ekipa ${f.crew}` : ''].filter(Boolean);
  return parts.length ? parts.join(', ') : 'cały projekt';
}

export function reportCsv(r: Report): string {
  return '﻿' + [r.columns, ...r.rows].map((row) => row.map(csvCell).join(';')).join('\r\n') + '\r\n';
}

/** PDF raportu: A4 poziomo, tabela z powtarzanym nagłówkiem, szerokości kolumn proporcjonalne do treści. */
export async function reportPdf(r: Report, o: { fonts: { latin: Uint8Array; latinExt: Uint8Array }; projectName: string; filter: string; date?: string }): Promise<{ bytes: Uint8Array; pages: number }> {
  const doc = await PDFDocument.create(); doc.setTitle(`${o.projectName} — ${r.title}`);
  const { text, width, fit, rgb } = await pdfTextKit(doc, o.fonts);
  const W = 297, H = 210, M = 10, FS = 7.5, ROW = 4.6, grey = rgb(0.45, 0.45, 0.45), red = rgb(0.75, 0.1, 0.1);
  const want = r.columns.map((c, i) => Math.min(70, Math.max(width(c, FS), ...r.rows.slice(0, 200).map((x) => width(x[i] ?? '', FS))) + 2));
  const k = (W - 2 * M) / want.reduce((a, b) => a + b, 0), cw = want.map((w) => w * k);
  let page = doc.addPage([W * PT, H * PT]), y = 0;
  const head = () => {
    y = H - M - 4; text(page, `${r.title} — ${o.projectName}`, M, y, 13); y -= 5;
    text(page, `${o.filter}${o.date ? ' · ' + o.date : ''} · ${r.rows.length} pozycji`, M, y, 8, grey); y -= 6;
    let x = M; r.columns.forEach((c, i) => { text(page, fit(c, cw[i] - 1, FS), x + 0.5, y, FS, grey); x += cw[i]; });
    page.drawLine({ start: { x: M * PT, y: (y - 1.4) * PT }, end: { x: (W - M) * PT, y: (y - 1.4) * PT }, thickness: 0.5 }); y -= ROW + 0.6;
  };
  head();
  for (const n of r.notes) { text(page, n, M, y, 8); y -= ROW; }
  for (const row of r.rows) {
    if (y < M + 4) { page = doc.addPage([W * PT, H * PT]); head(); }
    let x = M; row.forEach((c, i) => { text(page, fit(c, cw[i] - 1, FS), x + 0.5, y, FS, /BŁĄD/.test(c) || c === 'brakuje' ? red : undefined); x += cw[i]; });
    page.drawLine({ start: { x: M * PT, y: (y - 1.3) * PT }, end: { x: (W - M) * PT, y: (y - 1.3) * PT }, thickness: 0.1, color: grey }); y -= ROW;
  }
  if (!r.rows.length) text(page, 'Brak pozycji dla wybranego filtra.', M, y, 9, grey);
  return { bytes: await doc.save(), pages: doc.getPageCount() };
}
