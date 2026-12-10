import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PDFDocument } from 'pdf-lib';
import { diffProjects, diffText, diffCsv, diffPdf, diffSummary, NO_CHANGES } from '../src/projectDiff.ts';
import { rackCmd } from '../src/racks.ts';
import { routeCmd } from '../src/routes.ts';
import { cmd } from '../src/commands.ts';
import { Store } from '../src/store.ts';
import { fixture, clone } from './helpers.ts';

const raw = (n: string) => JSON.parse(readFileSync(fileURLToPath(new URL(`../fixtures/${n}`, import.meta.url)), 'utf8'));
const font = (f: string) => new Uint8Array(readFileSync(fileURLToPath(new URL(`../node_modules/@fontsource/roboto/files/${f}`, import.meta.url))));
const fonts = { latin: font('roboto-latin-400-normal.woff'), latinExt: font('roboto-latin-ext-400-normal.woff') };
const of = (d: ReturnType<typeof diffProjects>, cat: string) => d.changes.filter((c) => c.category === cat);

describe('Rewizje projektu: porównanie', () => {
  it('brak zmian daje jednoznaczny komunikat', () => {
    const p = fixture('conference-mini.json');
    const d = diffProjects(p, clone(p));
    expect(d.changes).toEqual([]); expect(diffText(d)).toBe(NO_CHANGES); expect(diffSummary(d)).toBe(NO_CHANGES);
  });

  it('pliki w różnych wersjach formatu są migrowane przed porównaniem (1.0 i 1.1 vs bieżący: bez zmian)', () => {
    expect(diffProjects(raw('conference-mini.json'), fixture('conference-mini.json')).changes).toEqual([]);
    const d = diffProjects(raw('routes-v1-1.json'), fixture('routes-v1-1.json'));
    expect(d.changes).toEqual([]); expect(d.fromFormat[0]).toBe('1.1.0-draft'); expect(d.migrated).toContain('v1.1-to-v1.2');
  });

  it('urządzenia: zmiana nazwy to zmiana (po ID), nie usunięcie i dodanie; dodane i usunięte', () => {
    const a = fixture('conference-mini.json'), b = clone(a);
    b.equipment.eqi_cam1.name = 'Kamera 1';
    b.equipment.eqi_x = { ...clone(a.equipment.eqi_cam2), name: 'CAM3' };
    delete b.equipment.eqi_net1; for (const [k, c] of Object.entries(b.connections)) if (c.to.instanceId === 'eqi_net1') { delete b.cables[c.cableId!]; delete b.connections[k]; }
    const d = of(diffProjects(a, b), 'urządzenia');
    expect(d.find((c) => c.id === 'eqi_cam1')).toMatchObject({ kind: 'zmienione', details: ['nazwa: CAM1 → Kamera 1'] });
    expect(d.find((c) => c.id === 'eqi_x')?.kind).toBe('dodane');
    expect(d.find((c) => c.id === 'eqi_net1')?.kind).toBe('usunięte');
    expect(d.filter((c) => c.kind !== 'zmienione')).toHaveLength(2);
  });

  it('połączenia jako „Urządzenie:Port → Urządzenie:Port”; zmiana końca i usunięcie', () => {
    const a = fixture('conference-mini.json'), b = clone(a);
    b.connections.cnx_2.to.portId = 'prt_in1'; b.connections.cnx_1.to.portId = 'prt_in2';
    delete b.connections.cnx_5; delete b.cables.cbl_5;
    const d = of(diffProjects(a, b), 'połączenia');
    expect(d.find((c) => c.id === 'cnx_5')).toMatchObject({ kind: 'usunięte', name: 'LED1:LAN → NET1:P2' });
    const ch = d.find((c) => c.id === 'cnx_2')!; expect(ch.kind).toBe('zmienione'); expect(ch.details[0]).toBe('było CAM2:SDI OUT → MIX1:SDI IN 2, jest CAM2:SDI OUT → MIX1:SDI IN 1');
  });

  it('kable: numer, długość i typ', () => {
    const a = fixture('conference-mini.json'), b = clone(a);
    b.cables.cbl_1.number = 'V101'; b.cables.cbl_1.lengthMm = 20000;
    const d = of(diffProjects(a, b), 'kable');
    expect(d).toHaveLength(1); expect(d[0].details).toEqual(['numer: V001 → V101', 'długość: 15 m → 20 m']);
    expect(d[0].name).toContain('CAM1:SDI OUT → MIX1:SDI IN 1');
  });

  it('racki, montaż i lokalizacja', () => {
    const a = fixture('conference-mini.json'), s = new Store(clone(a));
    s.dispatch('r', rackCmd.addRack('rck_1', { name: 'FOH', units: 4 }));
    const b1 = s.state; const d1 = diffProjects(a, b1);
    expect(of(d1, 'racki')).toMatchObject([{ kind: 'dodane', name: 'FOH' }]);
    s.dispatch('u', rackCmd.updateRack('rck_1', { name: 'FOH 2', depthMm: 600 }));
    const d2 = of(diffProjects(b1, s.state), 'racki');
    expect(d2[0].details).toEqual(['nazwa: FOH → FOH 2', 'głębokość [mm]: — → 600']);
  });

  it('trasy kablowe, sale i piętra; definicje z nową rewizją', () => {
    const a = fixture('routes-v1-1.json'), s = new Store(clone(a));
    const rid = Object.keys(a.spaces!.spc_scena.cableRoutes!)[0];
    s.dispatch('k', routeCmd.setRouteProps('spc_scena', rid, { kind: 'conduit', slackMm: 2000 }));
    s.dispatch('n', (d) => { d.spaces!.spc_r2.name = 'Reżyserka'; });
    const d = diffProjects(a, s.state);
    expect(of(d, 'trasy')[0].details).toEqual(['rodzaj: tray → conduit', 'zapas: — → 2 m']);
    expect(of(d, 'sale')).toHaveLength(1); expect(of(d, 'sale')[0].details[0]).toContain('→ Reżyserka');
    const c = fixture('revisions-two.json'), e = clone(c), defId = Object.keys(e.definitions)[0], def = e.definitions[defId];
    def.revisions[String(def.latestRevision + 1)] = clone(def.revisions[String(def.latestRevision)]); def.latestRevision++;
    expect(of(diffProjects(c, e), 'definicje')[0].details[0]).toMatch(/^nowe rewizje: \d+$/);
  });

  it('raport CSV i PDF', async () => {
    const a = fixture('conference-mini.json'), s = new Store(clone(a));
    s.dispatch('n', cmd.setCableNumber('cbl_1', 'V900'));
    const d = diffProjects(a, s.state);
    expect(diffCsv(d)).toContain('kable;zmienione;');
    const r = await diffPdf(d, { fonts, title: 'Zmiany' });
    expect(r.pages).toBe(1); expect((await PDFDocument.load(r.bytes)).getTitle()).toBe('Zmiany');
  });
});
