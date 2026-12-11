// Wypełnienie tras kablowych (#20). Liczone tylko przy pełnych danych: przekrój trasy, dopuszczalne wypełnienie (wpisane albo domyślne
// dla rodzaju) i średnica każdego kabla na trasie. Brak którejkolwiek danej = stan „nie da się ocenić” z listą braków, nigdy 0%.
// Kable na trasie = kable z długością oszacowaną po tej trasie (`estimateBasis.routes`); kable z długością wpisaną ręcznie nie mają przypisanej trasy.
import type { Project, Id, Cable } from './types.ts';
import { routesOf, routeKind, DEFAULT_MAX_FILL_PCT, type Route } from './routes.ts';

export interface RouteFill {
  state: 'ok' | 'over' | 'unknown';
  cables: Id[];
  /** Suma przekrojów kabli [mm²] (gdy wszystkie średnice znane). */
  usedMm2?: number;
  capacityMm2?: number;
  /** Wypełnienie w % przekroju trasy. */
  pct?: number;
  maxPct?: number;
  /** Powody stanu „nie da się ocenić”. */
  missing: string[];
}

/** Średnica kabla: własna albo z rejestru typu kabla (`diameterMm`). */
export const cableDiameter = (p: Project, c: Cable): number | undefined => c.diameterMm ?? (p.registries[c.cableTypeKey]?.diameterMm as number | undefined);

export function routeFill(p: Project, spaceId: Id, routeId: Id): RouteFill {
  const r: Route | undefined = routesOf(p, spaceId)[routeId];
  const cables = Object.entries(p.cables).filter(([, c]) => c.lengthSource === 'estimated' && c.estimateBasis?.routes?.includes(routeId)).map(([id]) => id);
  const missing: string[] = [];
  if (!r) return { state: 'unknown', cables, missing: ['brak trasy'] };
  const maxPct = r.maxFillPct ?? DEFAULT_MAX_FILL_PCT[routeKind(r)];
  if (!r.crossSectionMm2) missing.push('brak przekroju trasy');
  if (maxPct === undefined) missing.push('brak zasady układania (dopuszczalnego wypełnienia) dla tego rodzaju trasy');
  const noDia = cables.filter((id) => !cableDiameter(p, p.cables[id]));
  if (noDia.length) missing.push(`${noDia.length} ${noDia.length === 1 ? 'kabel' : 'kabli'} bez średnicy`);
  if (!cables.length) missing.push('brak kabli przypisanych do trasy (policz długości z planu)');
  const usedMm2 = noDia.length ? undefined : cables.reduce((s, id) => s + Math.PI * (cableDiameter(p, p.cables[id])! / 2) ** 2, 0);
  if (missing.length) return { state: 'unknown', cables, usedMm2, capacityMm2: r.crossSectionMm2, maxPct, missing };
  const pct = (usedMm2! / r.crossSectionMm2!) * 100;
  return { state: pct > maxPct! ? 'over' : 'ok', cables, usedMm2, capacityMm2: r.crossSectionMm2, pct, maxPct, missing };
}

/** Wszystkie trasy projektu z wypełnieniem (do walidacji i raportu). */
export function allRouteFills(p: Project): { spaceId: Id; routeId: Id; name: string; fill: RouteFill }[] {
  return Object.entries<any>(p.spaces ?? {}).flatMap(([sid, sp]) => Object.entries<Route>(sp?.cableRoutes ?? {}).map(([rid, r]) => ({ spaceId: sid, routeId: rid, name: r.name, fill: routeFill(p, sid, rid) })));
}

export const fmtFill = (f: RouteFill): string => f.state === 'unknown' ? `nie da się ocenić (${f.missing.join('; ')})`
  : `${Math.round(f.pct! * 10) / 10}% z dopuszczalnych ${f.maxPct}%${f.state === 'over' ? ' — PRZEKROCZONE' : ''}`;
