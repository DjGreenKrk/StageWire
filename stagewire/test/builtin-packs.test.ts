import { describe, it, expect } from 'vitest';
import { BUILTIN_IDS, BUILTIN_PACKS, loadedPacks, starterRegistries } from '../src/catalog/index.ts';
import { validatePack, sourceTrust, type Pack } from '../src/pack.ts';

// Pakiety wbudowane (#15): każdy jest poprawny, ma licencję, a każde urządzenie ma źródło danych.
const packs = BUILTIN_PACKS as Pack[];
const CATEGORY_GROUPS = ['audio', 'wideo', 'oświetlenie', 'sieć', 'sterowanie', 'synchronizacja', 'zasilanie', 'rigging', 'elektryka'];

describe('pakiety wbudowane', () => {
  it('lista BUILTIN_IDS odpowiada wczytanym pakietom wbudowanym', () => {
    expect(new Set(packs.map((p) => p.id))).toEqual(BUILTIN_IDS);
    for (const id of BUILTIN_IDS) expect(loadedPacks().some((p) => p.id === id), id).toBe(true);
  });
  it.each(packs.map((p) => [p.id, p] as const))('%s: przechodzi validatePack bez błędów i ma licencję', (_id, p) => {
    const rep = validatePack(p, starterRegistries);
    expect(rep.errors).toEqual([]);
    expect(p.license.trim().length).toBeGreaterThan(3);
  });
  it('każde urządzenie ma źródło; urządzenia z marką wskazują dokument (ref)', () => {
    for (const p of packs) for (const d of p.devices) {
      expect(d.source?.kind, `${p.id}/${d.key}`).toBeTruthy();
      if (d.manufacturer !== 'Generic') expect(d.source.ref?.trim(), `${p.id}/${d.key}: source.ref`).toBeTruthy();
    }
  });
  it('dane wygenerowane nie udają zweryfikowanych', () => {
    for (const p of packs) for (const d of p.devices) if (d.source.generated) expect(sourceTrust(d.source), `${p.id}/${d.key}`).not.toBe('verified');
  });
  it('pakiety z historią zmian opisują bieżącą wersję (nowe pakiety StageWire muszą ją mieć)', () => {
    for (const p of packs) {
      if (p.id.startsWith('stagewire-') && p.id !== 'stagewire-starter') expect(p.changelog?.length, `${p.id}: changelog`).toBeGreaterThan(0);
      if (p.changelog) expect(p.changelog.some((c) => c.version === p.version), `${p.id} ${p.version}`).toBe(true);
    }
  });
  it('kategorie należą do słownika grup (DEVICE-DB §4)', () => {
    for (const p of packs) for (const d of p.devices) expect(CATEGORY_GROUPS, `${p.id}/${d.key}: ${d.category}`).toContain(d.category.split(' / ')[0]);
  });
  it('biblioteka pokrywa wszystkie grupy scenariusza referencyjnego (audio, wideo, oświetlenie, sieć, zasilanie) sprzętem z marką', () => {
    const groups = new Set(packs.flatMap((p) => p.devices.filter((d) => d.manufacturer !== 'Generic').map((d) => d.category.split(' / ')[0])));
    for (const g of ['audio', 'wideo', 'oświetlenie', 'sieć', 'zasilanie']) expect(groups.has(g), g).toBe(true);
  });
});
