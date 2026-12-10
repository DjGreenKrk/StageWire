import { describe, it, expect } from 'vitest';
import { starterRegistries, catalogEntries } from '../src/catalog/index.ts';
import { validatePack, type Pack } from '../src/pack.ts';
import { applyTemplate, copyPorts, templateFor, CATEGORY_DICTIONARY, CATEGORY_TEMPLATES, presetsAvailable } from '../src/deviceBuild.ts';
import { diffPacks, bumpOf } from '../src/packDiff.ts';

const base = (): Pack => JSON.parse(JSON.stringify({
  format: 'stagewire-pack/1', id: 'test-pakiet', name: 'Test', version: '1.0.0', license: 'CC0',
  devices: [{ key: 'a', manufacturer: 'X', model: 'A', category: 'wideo / konwertery', dimensionsMm: { width: 1, depth: 1, height: 1 },
    ports: [{ key: 'in', label: 'IN', connector: 'std/hdmi-a', signals: ['std/hdmi'], direction: 'in' }], source: { kind: 'custom' } }],
  changelog: [{ version: '1.0.0', changes: ['Start'] }],
}));

describe('szablony kategorii i kopiowanie portów (kreator)', () => {
  it('każdy szablon używa dostępnych zestawów portów i kategorii ze słownika', () => {
    const ids = new Set(presetsAvailable(starterRegistries).map((p) => p.id));
    for (const t of CATEGORY_TEMPLATES) { expect(CATEGORY_DICTIONARY, t.category).toContain(t.category); for (const [id] of t.items) expect(ids.has(id), `${t.category}: ${id}`).toBe(true); }
  });
  it('szablon stageboxu daje 16 + 8 XLR, 2 LAN i zasilanie; numeracja ciągnie dalej istniejące porty', () => {
    const t = templateFor('audio / stageboxy ')!; expect(t).toBeTruthy();
    const ports = applyTemplate(t, [], starterRegistries);
    expect(ports.length).toBe(16 + 8 + 2 + 1);
    expect(ports.filter((p) => p.connector === 'std/xlr-3' && p.direction === 'in').at(-1)!.label).toBe('XLR IN 16');
    const more = applyTemplate(templateFor('audio / mikrofony')!, ports, starterRegistries);
    expect(more.map((p) => p.label)).toEqual(['XLR OUT 9']);
    expect(templateFor('kategoria nieznana')).toBeUndefined();
  });
  it('kopia portów z urządzenia z katalogu: te same etykiety, unikalne klucze, niezależne obiekty', () => {
    const src = catalogEntries.find((e) => e.key === 'stagewire-audio/s16')!;
    const first = copyPorts(src.ports, []), second = copyPorts(src.ports, first);
    expect(first.map((p) => p.label)).toEqual(src.ports.map((p) => p.label));
    const keys = [...first, ...second].map((p) => p.key.replace(/[-_]/g, ''));
    expect(new Set(keys).size).toBe(keys.length);
    first[0].signals.push('x'); expect(src.ports[0].signals).not.toContain('x');
  });
});

describe('changelog pakietu', () => {
  it('poprawny changelog bez uwag; brak wpisu dla bieżącej wersji to ostrzeżenie; błędne wpisy to błędy', () => {
    expect(validatePack(base(), starterRegistries)).toMatchObject({ errors: [], warnings: [] });
    const p = base(); p.version = '1.1.0';
    expect(validatePack(p, starterRegistries).warnings.join()).toContain('brak wpisu dla bieżącej wersji 1.1.0');
    const bad: any = base(); bad.changelog = [{ version: '1.0', changes: [] }, { version: '1.0.0', date: '10.12.2026', changes: ['a'] }, { version: '1.0.0', changes: ['b'] }];
    const errs = validatePack(bad, starterRegistries).errors.join('\n');
    expect(errs).toContain('changelog[0].version'); expect(errs).toContain('changelog[0].changes'); expect(errs).toContain('changelog[1].date'); expect(errs).toContain('opisana dwa razy');
  });
});

describe('packs diff: wymagane podniesienie wersji', () => {
  it('bumpOf', () => {
    expect(bumpOf('1.2.3', '1.2.4')).toBe('patch'); expect(bumpOf('1.2.3', '1.3.0')).toBe('minor'); expect(bumpOf('1.2.3', '2.0.0')).toBe('major');
    expect(bumpOf('1.2.3', '1.2.3')).toBe('none'); expect(bumpOf('1.2.3', '1.2.0')).toBe('downgrade');
  });
  it('poprawka opisu wymaga patch; brak zmiany wersji to problem', () => {
    const b = base(); b.devices[0].description = 'nowy opis';
    const d = diffPacks(base(), b); expect(d.changed).toEqual(['a']); expect(d.required).toBe('patch'); expect(d.problems.join()).toContain('wersja nie');
    b.version = '1.0.1'; b.changelog!.unshift({ version: '1.0.1', changes: ['Opis'] }); expect(diffPacks(base(), b).problems).toEqual([]);
  });
  it('nowy port lub urządzenie wymaga minor; patch nie wystarcza; brak changelogu jest zgłaszany', () => {
    const b = base(); b.devices[0].ports.push({ key: 'out', label: 'OUT', connector: 'std/hdmi-a', signals: ['std/hdmi'], direction: 'out' }); b.version = '1.0.1';
    const d = diffPacks(base(), b); expect(d.addedPorts).toEqual(['a/out']); expect(d.required).toBe('minor');
    expect(d.problems.join('\n')).toContain('wymaga podniesienia minor'); expect(d.problems.join('\n')).toContain('Brak wpisu changelog dla wersji 1.0.1');
  });
  it('usunięcie portu lub urządzenia wymaga major i trafia do zmian łamiących zgodność', () => {
    const b = base(); b.devices[0].ports = [{ key: 'in2', label: 'IN', connector: 'std/hdmi-a', signals: ['std/hdmi'], direction: 'in' }]; b.version = '2.0.0'; b.changelog!.unshift({ version: '2.0.0', changes: ['x'] });
    const d = diffPacks(base(), b); expect(d.required).toBe('major'); expect(d.breaking.join()).toContain('usunięte porty in'); expect(d.problems).toEqual([]);
    const c = base(); c.devices = [{ ...c.devices[0], key: 'b' }]; expect(diffPacks(base(), c).removed).toEqual(['a']);
  });
});
