// Porównanie dwóch wersji tego samego pakietu urządzeń: co się zmieniło, jakiej zmiany numeru wersji to wymaga (SemVer, DEVICE-DB §10)
// i czy historia zmian (changelog) opisuje nową wersję. Bez stanu katalogu: działa na dwóch plikach (CLI `packs diff`).
import type { Pack, PackDevice } from './pack.ts';
import { compareVersions } from './catalog/index.ts';

export type Bump = 'none' | 'patch' | 'minor' | 'major';
const RANK: Record<Bump, number> = { none: 0, patch: 1, minor: 2, major: 3 };
export interface PackDiff {
  added: string[]; removed: string[]; changed: string[];
  /** Porty dodane do istniejących urządzeń: `urządzenie/port`. */
  addedPorts: string[];
  /** Zmiany łamiące zgodność: usunięte urządzenia i porty (projekty zachowują swoje kopie, ale przepięcie zgubi połączenia). */
  breaking: string[];
  required: Bump; actual: Bump | 'downgrade';
  problems: string[];
}

function canon(v: unknown): string { return JSON.stringify(v, (_k, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1))) : x)); }
const content = (p: Pack) => canon({ ...p, version: undefined, changelog: undefined });

/** Rodzaj zmiany numeru między wersjami (0.x traktujemy jak każdą inną). */
export function bumpOf(from: string, to: string): Bump | 'downgrade' {
  const c = compareVersions(to, from); if (c < 0) return 'downgrade'; if (c === 0) return 'none';
  const [a, b] = [from, to].map((v) => v.split('.').map(Number));
  return b[0] !== a[0] ? 'major' : b[1] !== a[1] ? 'minor' : 'patch';
}

export function diffPacks(prev: Pack, next: Pack): PackDiff {
  const d: PackDiff = { added: [], removed: [], changed: [], addedPorts: [], breaking: [], required: 'none', actual: bumpOf(prev.version, next.version), problems: [] };
  if (prev.id !== next.id) d.problems.push(`Różne identyfikatory pakietów (${prev.id} i ${next.id}): to nie są wersje tego samego pakietu`);
  const oldD = new Map<string, PackDevice>(prev.devices.map((x) => [x.key, x])), newD = new Map<string, PackDevice>(next.devices.map((x) => [x.key, x]));
  for (const [k, n] of newD) {
    const o = oldD.get(k);
    if (!o) { d.added.push(k); continue; }
    if (canon(o) !== canon(n)) d.changed.push(k);
    for (const q of n.ports) if (!o.ports.some((x) => x.key === q.key)) d.addedPorts.push(`${k}/${q.key}`);
    const gone = o.ports.filter((q) => !n.ports.some((x) => x.key === q.key)).map((q) => q.key);
    if (gone.length) d.breaking.push(`urządzenie ${k}: usunięte porty ${gone.join(', ')}`);
  }
  for (const k of oldD.keys()) if (!newD.has(k)) { d.removed.push(k); d.breaking.push(`urządzenie ${k} zostało usunięte z pakietu`); }
  for (const k of Object.keys(prev.registries ?? {})) if (!next.registries?.[k]) d.breaking.push(`wpis rejestru ${k} został usunięty`);
  const regAdded = Object.keys(next.registries ?? {}).some((k) => !prev.registries?.[k]);
  d.required = d.breaking.length ? 'major' : d.added.length || d.addedPorts.length || regAdded ? 'minor' : content(prev) !== content(next) ? 'patch' : 'none';
  if (d.actual === 'downgrade') d.problems.push(`Nowa wersja ${next.version} jest niższa niż ${prev.version}`);
  else if (RANK[d.actual] < RANK[d.required]) d.problems.push(d.actual === 'none'
    ? `Treść się zmieniła, a wersja nie (${next.version}): podnieś co najmniej ${d.required}`
    : `Zmiana wymaga podniesienia ${d.required}, a wersja zmieniła się tylko o ${d.actual} (${prev.version} → ${next.version})`);
  if (d.actual !== 'none' && d.actual !== 'downgrade' && !next.changelog?.some((c) => c.version === next.version)) d.problems.push(`Brak wpisu changelog dla wersji ${next.version}`);
  return d;
}
