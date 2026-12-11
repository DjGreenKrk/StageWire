import { describe, it, expect } from 'vitest';
import { zipSync, strToU8 } from 'fflate';
import { gdtfFromXml, gdtfFromZip, gdtfPack } from '../src/gdtf.ts';
import { validatePack, deviceToRevision, revisionToDevice } from '../src/pack.ts';
import { starterRegistries } from '../src/catalog/index.ts';
import { dmxCmd, dmxIssues, dmxLabel, dmxFootprint } from '../src/dmx.ts';
import { mvrExport, readMvr, planMvrImport, applyMvrImport, parseAddress, parseMatrix, matrixText, fixtureUuid, stableUuid, parseMvrScene } from '../src/mvr.ts';
import { parseXml, find } from '../src/xml.ts';
import { validate } from '../src/validation.ts';
import { schemaErrors } from '../src/format.ts';
import { cmd } from '../src/commands.ts';
import { Store } from '../src/store.ts';
import { fixture } from './helpers.ts';

// Syntetyczny GDTF (bez danych producenta): 2 tryby, złącza DMX In/Out XLR5, PowerCon in/out, RJ45, nieznane złącze; moc z WiringObject.
const GDTF = `<?xml version="1.0" encoding="UTF-8"?>
<GDTF DataVersion="1.2">
  <FixtureType Name="Spot 1" ShortName="S1" LongName="Testowy Spot 1" Manufacturer="Fikcyjna &amp; Spółka" Description="Oprawa testowa" FixtureTypeID="1B2C3D4E-0000-4000-8000-000000000001">
    <AttributeDefinitions><Attributes/></AttributeDefinitions>
    <Wheels/>
    <PhysicalDescriptions>
      <Properties><Weight Value="18.5"/></Properties>
      <Connectors>
        <Connector Name="DMX In" Type="XLR5"/><Connector Name="DMX Out" Type="XLR5"/>
        <Connector Name="Power In" Type="PowerConTRUE1"/><Connector Name="Power Thru" Type="PowerConTRUE1"/>
        <Connector Name="Ethernet" Type="RJ45"/><Connector Name="Serwis" Type="USB-A"/>
      </Connectors>
    </PhysicalDescriptions>
    <Models><Model Name="Base" Length="0.25" Width="0.4" Height="0.6" PrimitiveType="Cube"/></Models>
    <Geometries><Geometry Name="Base" Model="Base" Position="{1,0,0,0}{0,1,0,0}{0,0,1,0}{0,0,0,1}"><WiringObject Name="PSU" ComponentType="Consumer" ElectricalPayLoad="450"/></Geometry></Geometries>
    <DMXModes>
      <DMXMode Name="Standard" Geometry="Base"><DMXChannels><DMXChannel DMXBreak="1" Offset="1,2"/><DMXChannel DMXBreak="1" Offset="3"/><DMXChannel DMXBreak="1" Offset="16"/><DMXChannel DMXBreak="1" Offset="None"/></DMXChannels></DMXMode>
      <DMXMode Name="Basic" Geometry="Base"><DMXChannels><DMXChannel DMXBreak="1" Offset="1"/><DMXChannel DMXBreak="1" Offset="8"/></DMXChannels></DMXMode>
    </DMXModes>
    <Revisions/>
  </FixtureType>
</GDTF>`;

describe('XML', () => {
  it('parsuje atrybuty, encje, CDATA i komentarze; odrzuca niezgodne znaczniki', () => {
    const d = parseXml('<?xml version="1.0"?><!-- c --><a x="1 &lt; 2"><b>t&amp;u<![CDATA[<x>]]></b><c/></a>');
    expect(find(d, 'a')!.attrs.x).toBe('1 < 2');
    expect(find(d, 'b')!.text).toBe('t&u<x>');
    expect(() => parseXml('<a><b></a>')).toThrow();
  });
});

describe('Import GDTF', () => {
  it('mapuje producenta, model, wagę, moc, wymiary, złącza i tryby; pakiet przechodzi walidację', () => {
    const { device, skipped, notes } = gdtfFromXml(GDTF, { file: 'Fikcyjna@Spot1.gdtf' });
    expect(device.manufacturer).toBe('Fikcyjna & Spółka');
    expect(device.model).toBe('Testowy Spot 1');
    expect(device.weightKg).toBe(18.5);
    expect(device.powerW).toBe(450);
    expect(device.dimensionsMm).toEqual({ width: 400, depth: 250, height: 600 });
    expect(device.ports.map((p) => [p.label, p.connector, p.direction])).toEqual([
      ['DMX In', 'std/xlr-5', 'in'], ['DMX Out', 'std/xlr-5', 'out'], ['Power In', 'std/powercon', 'in'], ['Power Thru', 'std/powercon', 'out'], ['Ethernet', 'std/rj45', 'in'],
    ]);
    expect(skipped).toEqual(expect.arrayContaining(['AttributeDefinitions', 'Wheels', 'Revisions', 'złącze „Serwis” (USB-A)']));
    expect(notes).toEqual([]);
    expect(device.ext).toEqual({ gdtf: { fixtureTypeId: '1B2C3D4E-0000-4000-8000-000000000001', dataVersion: '1.2', file: 'Fikcyjna@Spot1.gdtf', modes: [{ name: 'Standard', channels: 16 }, { name: 'Basic', channels: 8 }] } });
    expect(device.source).toMatchObject({ kind: 'datasheet', generated: true });
    const rep = validatePack(gdtfPack([device]), { ...starterRegistries });
    expect(rep.errors).toEqual([]);
    const rev = deviceToRevision(rep.pack!, device);
    expect(rev.ext).toEqual(device.ext);
    expect(revisionToDevice(rev, device.key).ext).toEqual(device.ext);
  });
  it('plik .gdtf (ZIP); brak danych → założone DMX In i uwagi zamiast zgadywania', () => {
    const bare = '<GDTF><FixtureType Name="Goła" Manufacturer="X" FixtureTypeID="U1"><DMXModes/></FixtureType></GDTF>';
    const { device, notes } = gdtfFromZip(zipSync({ 'description.xml': strToU8(bare) }), { file: 'x.gdtf' });
    expect(device.ports).toEqual([expect.objectContaining({ key: 'dmx-in', connector: 'std/xlr-5', note: expect.stringContaining('założone') })]);
    expect(device.powerW).toBeUndefined();
    expect(notes.join('\n')).toMatch(/mocy.*nieznany/);
    expect(notes.join('\n')).toMatch(/wymiarów/);
    expect(() => gdtfFromZip(zipSync({ 'inny.xml': strToU8('<a/>') }))).toThrow(/description\.xml/);
    expect(() => gdtfFromXml('<Inny/>')).toThrow(/GDTF/);
  });
});

/** dmx-mini z definicją FIX1 uzupełnioną o ext.gdtf (jak po imporcie GDTF). */
function withGdtf() {
  const s = new Store(fixture('dmx-mini.json'), { invariants: 'both' });
  const g = gdtfFromXml(GDTF, { file: 'Fikcyjna@Spot1.gdtf' }).device.ext;
  s.dispatch('gdtf', cmd.editDefinition('eqd_fix', (r) => { r.ext = JSON.parse(JSON.stringify(g)); }));
  s.dispatch('ver', (d) => { d.equipment.eqi_fix1.definitionRevision = d.definitions.eqd_fix.latestRevision; });
  return s;
}

describe('Adresowanie DMX', () => {
  it('adres, tryb, kolizje V-063, zakres V-064, nieznane kanały V-065; zgodność ze schematem', () => {
    const s = withGdtf();
    s.dispatch('a', dmxCmd.setAddress('eqi_fix1', { universe: 1, address: 500 }));
    expect(dmxFootprint(s.state, 'eqi_fix1')).toEqual({ mode: 'Standard', channels: 16 });
    expect(dmxLabel(s.state, 'eqi_fix1')).toBe('1.500 (Standard, 16 kan.)');
    expect(validate(s.state).filter((i) => i.ruleId === 'V-064')).toHaveLength(1);
    s.dispatch('b', dmxCmd.setAddress('eqi_fix1', { universe: 1, address: 101, mode: 'Basic' }));
    expect(dmxLabel(s.state, 'eqi_fix1')).toBe('1.101 (Basic, 8 kan.)');
    s.dispatch('c', dmxCmd.setAddress('eqi_led1', { universe: 1, address: 105 }));
    const codes = dmxIssues(s.state).map((i) => i.code);
    expect(codes).toEqual(['V-065']); // LED1 bez GDTF: kanały nieznane, kolizji nie oceniamy
    expect(schemaErrors(s.state)).toEqual([]);
    expect(() => s.dispatch('x', dmxCmd.setAddress('eqi_fix1', { universe: 1, address: 513 }))).toThrow(/1–512/);
  });
  it('autoadresowanie po kolei i przejście do następnego universe; kolizja dwóch opraw', () => {
    const s = withGdtf();
    s.dispatch('dup', cmd.addInstance('eqd_fix', 'FIX2', 'eqi_fix2'));
    s.dispatch('dup2', cmd.addInstance('eqd_fix', 'FIX3', 'eqi_fix3'));
    s.dispatch('auto', dmxCmd.autoAddress(['eqi_fix1', 'eqi_fix2', 'eqi_fix3'], 2, 481));
    const a = (id: string) => (s.state.equipment[id] as { dmx?: unknown }).dmx;
    expect([a('eqi_fix1'), a('eqi_fix2'), a('eqi_fix3')]).toEqual([{ universe: 2, address: 481, mode: 'Standard' }, { universe: 2, address: 497, mode: 'Standard' }, { universe: 3, address: 1, mode: 'Standard' }]);
    s.dispatch('kol', dmxCmd.setAddress('eqi_fix3', { universe: 2, address: 490, mode: 'Basic' }));
    expect(dmxIssues(s.state)).toEqual([expect.objectContaining({ code: 'V-063', ids: ['eqi_fix1', 'eqi_fix3'] }), expect.objectContaining({ code: 'V-063', ids: ['eqi_fix3', 'eqi_fix2'] })]);
    expect(() => s.dispatch('led', dmxCmd.autoAddress(['eqi_led1'], 1))).toThrow(/nieznana liczba kanałów/);
  });
});

describe('MVR', () => {
  it('adres i macierz: zapis bezwzględny i universe.adres; obrót CCW wokół Z', () => {
    expect(parseAddress('1025')).toEqual({ universe: 3, address: 1 });
    expect(parseAddress('2.17')).toEqual({ universe: 2, address: 17 });
    expect(parseAddress('0')).toBeUndefined();
    expect(parseMatrix(matrixText(1000, -2000, 300, 90))).toEqual({ x: 1000, y: -2000, z: 300, deg: 90 });
    expect(stableUuid('a')).toMatch(/^[0-9A-F]{8}-[0-9A-F]{4}-5[0-9A-F]{3}-[89AB][0-9A-F]{3}-[0-9A-F]{12}$/);
    expect(stableUuid('a')).toBe(stableUuid('a'));
    expect(stableUuid('a')).not.toBe(stableUuid('b'));
  });
  it('eksport → import do tego samego projektu odtwarza położenie, obrót i adres (round-trip)', () => {
    const s = withGdtf();
    s.dispatch('a', dmxCmd.setAddress('eqi_fix1', { universe: 2, address: 17, mode: 'Basic' }));
    s.dispatch('rot', (d) => { d.placements!.plc_fix1.rotationDeg = 45; });
    const before = JSON.parse(JSON.stringify({ pl: s.state.placements!.plc_fix1, dmx: (s.state.equipment.eqi_fix1 as any).dmx }));
    const { bytes, report } = mvrExport(s.state, { version: 't' });
    expect(report).toEqual({ exported: 1, skipped: [] });
    const scene = readMvr(bytes);
    expect(scene.fixtures).toEqual([expect.objectContaining({ uuid: fixtureUuid(s.state, 'eqi_fix1'), name: 'FIX1', x: 8000, y: 9000, z: 5300, gdtfSpec: 'Fikcyjna@Spot1.gdtf', gdtfMode: 'Basic', address: { universe: 2, address: 17 } })]);
    expect(scene.unsupported).toEqual([]);
    // zmiana w projekcie, potem import przywraca stan z pliku
    s.dispatch('mv', (d) => { d.placements!.plc_fix1.position = { x: 1, y: 1, z: 1 }; d.placements!.plc_fix1.rotationDeg = 0; delete (d.equipment.eqi_fix1 as any).dmx; });
    const plan = planMvrImport(s.state, scene);
    expect(plan.update.map((u) => u.instId)).toEqual(['eqi_fix1']);
    s.dispatch('imp', applyMvrImport(plan, 'spc_hall', () => { throw new Error('nie tworzymy'); }));
    expect({ pl: s.state.placements!.plc_fix1, dmx: (s.state.equipment.eqi_fix1 as any).dmx }).toEqual(before);
  });
  it('import obcej sceny: nowe oprawy z definicji GDTF projektu, brakujące definicje i nieobsługiwane elementy w raporcie', () => {
    const s = withGdtf();
    const xml = `<GeneralSceneDescription verMajor="1" verMinor="6"><UserData><Data provider="X"><Cokolwiek/></Data></UserData><Scene><AUXData><Symdef name="s" uuid="S"/></AUXData><Layers><Layer name="L" uuid="L1"><ChildList>
      <Fixture name="Spot A" uuid="aaaaaaaa-0000-4000-8000-000000000001"><Matrix>{0,1,0}{-1,0,0}{0,0,1}{3000,4000,6000}</Matrix><GDTFSpec>Fikcyjna@Spot1.gdtf</GDTFSpec><GDTFMode>Standard</GDTFMode><Addresses><Address break="0">513</Address></Addresses><FixtureID>101</FixtureID></Fixture>
      <Fixture name="Wash" uuid="aaaaaaaa-0000-4000-8000-000000000002"><Matrix>{1,0,0}{0,1,0}{0,0,1}{0,0,0}</Matrix><GDTFSpec>Inna@Wash.gdtf</GDTFSpec><GDTFMode>M</GDTFMode><Addresses/><FixtureID>102</FixtureID></Fixture>
      <Truss name="T" uuid="T1"/><SceneObject name="O" uuid="O1"/>
    </ChildList></Layer></Layers></Scene></GeneralSceneDescription>`;
    const scene = { ...parseMvrScene(xml), gdtf: {} };
    expect(scene.unsupported.map((u) => u.name)).toEqual(expect.arrayContaining(['Truss', 'SceneObject', 'Symdef']));
    expect(scene.unsupported.map((u) => u.name)).not.toContain('Cokolwiek');
    const plan = planMvrImport(s.state, scene);
    expect(plan.create).toEqual([expect.objectContaining({ defId: 'eqd_fix' })]);
    expect(plan.missing.map((f) => f.name)).toEqual(['Wash']);
    s.dispatch('imp', applyMvrImport(plan, 'spc_hall', (d, c) => { d.equipment.eqi_spa = { definitionId: c.defId!, definitionRevision: d.definitions[c.defId!].latestRevision, name: c.f.name, supply: 'unknown', portOverrides: {} }; return 'eqi_spa'; }));
    expect(s.state.placements!.plc_spa).toMatchObject({ spaceId: 'spc_hall', position: { x: 3000, y: 4000, z: 6000 }, rotationDeg: 90 });
    expect((s.state.equipment.eqi_spa as any).dmx).toEqual({ universe: 2, address: 1, mode: 'Standard' });
    expect(schemaErrors(s.state)).toEqual([]);
  });
  it('urządzenia bez planu nie trafiają do eksportu i są w raporcie', () => {
    const s = withGdtf();
    s.dispatch('rm', (d) => { delete d.placements!.plc_fix1; });
    expect(mvrExport(s.state).report).toEqual({ exported: 0, skipped: [{ id: 'eqi_fix1', name: 'FIX1', reason: 'nie stoi na planie' }] });
  });
});
