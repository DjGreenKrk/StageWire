import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { assemblyCmd, buildReport, filteredDevices, filteredConnections, crewsOf, reportCsv, reportPdf, filterLabel } from '../src/assembly.ts';
import { migrateProject } from '../src/migrations.ts';
import { schemaErrors } from '../src/format.ts';
import { groupCmd } from '../src/groups.ts';
import { Store } from '../src/store.ts';
import { fixture, clone } from './helpers.ts';

const font = (f: string) => new Uint8Array(readFileSync(fileURLToPath(new URL(`../node_modules/@fontsource/roboto/files/${f}`, import.meta.url))));
const fonts = { latin: font('roboto-latin-400-normal.woff'), latinExt: font('roboto-latin-ext-400-normal.woff') };
// conference-mini: CAM1, CAM2 → MIX1 → LED1; MIX1 i LED1 → NET1; kable V001…
const mk = () => new Store(fixture('conference-mini.json'), { invariants: 'both' });

describe('Dokumentacja montażowa', () => {
  it('status i ekipa zapisują się w projekcie i przechodzą schemat; stare projekty bez statusu migrują bez zmian danych', () => {
    const s = mk();
    s.dispatch('st', assemblyCmd.setStatus([{ kind: 'cable', id: 'cbl_1' }, { kind: 'equipment', id: 'eqi_cam1' }], 'tested'));
    s.dispatch('ek', assemblyCmd.setCrew([{ kind: 'cable', id: 'cbl_1' }, { kind: 'cable', id: 'cbl_2' }], 'Wizja'));
    expect(s.state.cables.cbl_1).toMatchObject({ workStatus: 'tested', crew: 'Wizja' });
    expect(schemaErrors(s.state)).toEqual([]);
    expect(crewsOf(s.state)).toEqual(['Wizja']);
    expect(() => s.dispatch('x', assemblyCmd.setStatus([{ kind: 'cable', id: 'cbl_1' }], 'zły' as any))).toThrow();
    const old = JSON.parse(readFileSync(fileURLToPath(new URL('../fixtures/routes-v1-1.json', import.meta.url)), 'utf8'));
    const r = migrateProject(old);
    expect(r.applied).toContain('v1.2-to-v1.3'); expect(r.json.formatVersion).toBe('1.3.0-draft');
    expect(Object.values(r.json.cables).every((c: any) => c.workStatus === undefined)).toBe(true);
  });

  it('status nie zastępuje walidacji: kabel „przetestowany” z błędem nadal pokazuje błąd', () => {
    const s = mk();
    s.dispatch('st', assemblyCmd.setStatus([{ kind: 'cable', id: 'cbl_1' }], 'tested'));
    s.dispatch('bad', (d) => { d.cables.cbl_2.number = 'V001'; }); // zdublowany numer kabla
    const r = buildReport(s.state, 'cable-cards'), i = r.columns.indexOf('Uwagi walidacji'), st = r.columns.indexOf('Status');
    const row = r.rows.find((x) => x[0] === 'V001' && x[st] === 'przetestowany')!;
    expect(row).toBeDefined(); expect(row[i]).toMatch(/BŁĄD|ostrz\./);
  });

  it('filtry: ekipa, strefa (grupa) i sala działają we wszystkich raportach', () => {
    const s = mk();
    s.dispatch('ek', assemblyCmd.setCrew([{ kind: 'cable', id: 'cbl_1' }, { kind: 'equipment', id: 'eqi_cam1' }], 'Wizja'));
    expect(filteredConnections(s.state, { crew: 'Wizja' })).toEqual(['cnx_1']);
    expect(filteredDevices(s.state, { crew: 'Wizja' })).toEqual(['eqi_cam1']);
    s.dispatch('g', groupCmd.add('grp_scena', 'Scena', ['eqi_cam1', 'eqi_cam2']));
    const f = { groupId: 'grp_scena' };
    expect(filteredDevices(s.state, f).sort()).toEqual(['eqi_cam1', 'eqi_cam2']);
    expect(filteredConnections(s.state, f).sort()).toEqual(['cnx_1', 'cnx_2']);
    for (const k of ['cable-cards', 'device-cards', 'patch', 'pack', 'teardown'] as const) {
      const all = buildReport(s.state, k).rows.length, some = buildReport(s.state, k, f).rows.length;
      expect(some).toBeLessThanOrEqual(all); expect(some).toBeGreaterThan(0);
    }
    expect(filterLabel(s.state, f)).toBe('strefa Scena');
    const fl = fixture('floors-rooms.json'), sid = Object.keys(fl.spaces!)[0];
    expect(filteredDevices(fl, { spaceId: sid }).length).toBeLessThanOrEqual(Object.keys(fl.equipment).length);
  });

  it('packlista grupuje sprzęt po modelu i liczbie, kable po typie i długości', () => {
    const s = mk(), r = buildReport(s.state, 'pack');
    const cams = r.rows.find((x) => x[0] === 'urządzenie' && x[1].includes('Camera'));
    expect(cams?.[3]).toBe('2');
    const sdi = r.rows.filter((x) => x[0] === 'kabel' && x[2] === '15');
    expect(sdi.length).toBeGreaterThan(0); expect(Number(sdi[0][3])).toBeGreaterThanOrEqual(2);
  });

  it('demontaż i zwrot: brakujące na górze, niezwrócone liczone', () => {
    const s = mk();
    s.dispatch('r', assemblyCmd.setReturn(['eqi_cam1', 'eqi_cam2', 'eqi_mix1'], 'returned'));
    s.dispatch('m', assemblyCmd.setReturn(['eqi_net1'], 'missing'));
    const r = buildReport(s.state, 'teardown');
    expect(r.rows[0]).toEqual(expect.arrayContaining(['brakuje', 'NET1']));
    expect(r.notes).toEqual(['Brakujące urządzenia: 1.', 'Bez potwierdzenia zwrotu: 1.']);
    expect(r.rows[1][0]).toBe('niezwrócony');
  });

  it('CSV i PDF dla każdego raportu', async () => {
    const s = mk();
    for (const k of ['cable-cards', 'device-cards', 'patch', 'pack', 'teardown'] as const) {
      const r = buildReport(clone(s.state), k);
      expect(reportCsv(r).split('\r\n')[0]).toContain(r.columns[0]);
      const pdf = await reportPdf(r, { fonts, projectName: 'Próba', filter: 'cały projekt' });
      expect(pdf.pages).toBeGreaterThanOrEqual(1);
    }
  });
});
