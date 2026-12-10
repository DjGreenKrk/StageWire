// Etykiety kabli (roadmapa #3, P1): po jednej etykiecie na każdy koniec kabla, do druku na arkuszach (PDF) albo w programie drukarki etykiet (CSV).
// Etykieta mówi, który to kabel (numer), na który koniec ją nakleić i dokąd prowadzą oba końce; kod QR wskazuje projekt i kabel (`qr.ts`).
import type { Project, Id } from './types.ts';
import { locationLabel, enclosureOf } from './location.ts';
import { csvCell } from './reports.ts';
import { cableQrText } from './qr.ts';

export interface CableLabelEnd { device: string; port: string; location?: string }

export interface CableLabel {
  cableId: Id;
  number: string;
  /** Koniec kabla, na który trafia etykieta: A = „z”, B = „do” (kierunek połączenia). `undefined` przy jednej etykiecie na kabel. */
  end?: 'A' | 'B';
  /** Koniec, przy którym etykieta jest naklejona (przy jednej etykiecie na kabel: koniec A). */
  here: CableLabelEnd;
  /** Drugi koniec kabla. */
  there: CableLabelEnd;
  cableType: string;
  signal: string;
  lengthMm?: number;
  lengthSource?: 'manual' | 'estimated' | 'unknown';
  /** Treść kodu QR: `stagewire:<projekt>/<kabel>`. */
  qr: string;
}

export interface CableLabelSet {
  labels: CableLabel[];
  /** Kable fizyczne bez numeru: pominięte, bo etykieta bez numeru nic nie mówi. */
  unnumbered: number;
}

export interface CableLabelOptions {
  /** Etykieta na każdy koniec (domyślnie) albo jedna na kabel. */
  perEnd?: boolean;
  /** Tylko kable podłączone do tych obiektów (urządzenia, szafy, racki — także do urządzeń w nich zamontowanych). Brak = cały projekt. */
  only?: Id[];
}

/** Czy urządzenie jest jednym z obiektów albo siedzi (pośrednio) w jednej z obudów z listy. */
function within(p: Project, id: Id, set: Set<Id>): boolean {
  for (let cur: Id | undefined = id, depth = 0; cur && depth < 6; cur = enclosureOf(p, cur)?.id, depth++) if (set.has(cur)) return true;
  return false;
}

const regName = (p: Project, k: string) => (p.registries[k]?.name as string | undefined) ?? k;

function endOf(p: Project, ref: { instanceId: Id; portId: Id }): CableLabelEnd {
  const inst = p.equipment[ref.instanceId];
  const port = inst.portOverrides?.[ref.portId]?.label ?? p.definitions[inst.definitionId].revisions[String(inst.definitionRevision)].ports[ref.portId].label;
  const location = locationLabel(p, ref.instanceId);
  return { device: inst.name, port, ...(location ? { location } : {}) };
}

/** Etykiety dla kabli fizycznych z numerem, posortowane naturalnie po numerze (V2 przed V10), koniec A przed B. */
export function cableLabels(p: Project, o: CableLabelOptions = {}): CableLabelSet {
  const perEnd = o.perEnd ?? true;
  const labels: CableLabel[] = [];
  let unnumbered = 0;
  const only = o.only ? new Set(o.only) : undefined;
  for (const c of Object.values(p.connections)) {
    if (c.medium !== 'physical' || !c.cableId) continue;
    if (only && !within(p, c.from.instanceId, only) && !within(p, c.to.instanceId, only)) continue;
    const cab = p.cables[c.cableId];
    if (!cab) continue;
    if (!cab.number) { unnumbered++; continue; }
    const a = endOf(p, c.from), b = endOf(p, c.to);
    const base = { cableId: c.cableId, number: cab.number, cableType: regName(p, cab.cableTypeKey), signal: regName(p, c.signalKey), lengthMm: cab.lengthMm, lengthSource: cab.lengthSource, qr: cableQrText(p.id, c.cableId) };
    if (perEnd) labels.push({ ...base, end: 'A', here: a, there: b }, { ...base, end: 'B', here: b, there: a });
    else labels.push({ ...base, here: a, there: b });
  }
  // porównanie numeryczne uznaje „V2” i „V002” za równe: rozstrzygamy po dokładnym napisie i kablu, żeby etykiety A i B jednego kabla stały obok siebie
  const byNum = new Intl.Collator('pl', { numeric: true });
  labels.sort((x, y) => byNum.compare(x.number, y.number) || (x.number < y.number ? -1 : x.number > y.number ? 1 : 0) || (x.cableId < y.cableId ? -1 : x.cableId > y.cableId ? 1 : 0) || (x.end ?? '').localeCompare(y.end ?? ''));
  return { labels, unnumbered };
}

/** Długość w metrach z przecinkiem, „~” gdy oszacowana z planu; pusta, gdy nieznana. */
export function labelLength(l: Pick<CableLabel, 'lengthMm' | 'lengthSource'>): string {
  if (l.lengthMm === undefined) return '';
  return `${l.lengthSource === 'estimated' ? '~' : ''}${String(Math.round(l.lengthMm / 10) / 100).replace('.', ',')} m`;
}

/**
 * CSV etykiet (jeden wiersz = jedna etykieta) do importu w programach drukarek etykiet (np. DYMO Connect, Brady Workstation, P-touch Editor):
 * UTF-8 z BOM, separator średnik, CRLF, jak lista kabli. Kolejność kolumn jest stała (programy drukarek mapują pola po kolumnach):
 * Numer; Koniec (A/B, puste przy jednej etykiecie na kabel); Tu: urządzenie; Tu: port; Tu: lokalizacja; Drugi koniec: urządzenie;
 * Drugi koniec: port; Drugi koniec: lokalizacja; Typ kabla; Sygnał; Długość (np. „12,5 m”, „~” = oszacowana z planu); QR (treść kodu do pola kodu kreskowego QR).
 * Nowe kolumny dochodzą tylko na końcu.
 */
export const LABEL_CSV_COLUMNS = ['Numer', 'Koniec', 'Tu: urządzenie', 'Tu: port', 'Tu: lokalizacja', 'Drugi koniec: urządzenie', 'Drugi koniec: port', 'Drugi koniec: lokalizacja', 'Typ kabla', 'Sygnał', 'Długość', 'QR'] as const;

export function cableLabelsCsv(set: CableLabelSet): string {
  const lines = [LABEL_CSV_COLUMNS.join(';')];
  for (const l of set.labels) {
    lines.push([l.number, l.end ?? '', l.here.device, l.here.port, l.here.location, l.there.device, l.there.port, l.there.location, l.cableType, l.signal, labelLength(l), l.qr].map(csvCell).join(';'));
  }
  return '﻿' + lines.join('\r\n') + '\r\n';
}
