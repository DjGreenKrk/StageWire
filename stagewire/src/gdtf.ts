// Import definicji urządzeń z plików GDTF (DIN SPEC 15800): .gdtf to ZIP z description.xml.
// Mapowanie i lista pomijanych elementów: docs/mvp/MVR-GDTF-MAPPING.md. Dane trafiają do pakietu
// użytkownika jako "wygenerowane, niezweryfikowane"; tryby DMX i FixtureTypeID w polu ext.gdtf.
import { unzipSync, strFromU8 } from 'fflate';
import { parseXml, find, findAll, child, type XmlEl } from './xml.ts';
import { PACK_FORMAT, deviceKeyFor, type Pack, type PackDevice, type PackPort } from './pack.ts';

export interface GdtfMode { name: string; channels: number }
export interface GdtfExt { fixtureTypeId: string; dataVersion?: string; file?: string; modes: GdtfMode[] }
export interface GdtfImport { device: PackDevice; skipped: string[]; notes: string[] }

/** Typ złącza GDTF → złącze i sygnały StageWire. Kolejność ma znaczenie (XLR5 przed XLR3). */
const CONNECTOR_MAP: { re: RegExp; connector: string; signals: string[]; power?: boolean }[] = [
  { re: /xlr\s*-?\s*5|dmx\s*512\s*5/i, connector: 'std/xlr-5', signals: ['std/dmx'] },
  { re: /xlr\s*-?\s*3/i, connector: 'std/xlr-3', signals: ['std/dmx'] },
  { re: /xlr\s*-?\s*4/i, connector: 'std/xlr-4', signals: ['std/power-dc'], power: true },
  { re: /powercon/i, connector: 'std/powercon', signals: ['std/power-ac'], power: true },
  { re: /c14|c13|iec/i, connector: 'std/iec-c14', signals: ['std/power-ac'], power: true },
  { re: /schuko|cee\s*7/i, connector: 'std/schuko', signals: ['std/power-ac'], power: true },
  { re: /rj\s*-?\s*45|ethercon|ethernet/i, connector: 'std/rj45', signals: ['std/ethernet', 'std/artnet', 'std/sacn'] },
];
export const GDTF_CONNECTORS = CONNECTOR_MAP.map((m) => m.connector);

/** Elementy description.xml, które import świadomie pomija (opis w MVR-GDTF-MAPPING.md). */
const IGNORED = ['AttributeDefinitions', 'Wheels', 'Revisions', 'FTPresets', 'Protocols', 'Emitters', 'Filters', 'ColorSpace', 'DMXProfiles', 'CRIs'];

const num = (s: string | undefined) => { if (s === undefined || s.trim() === '') return undefined; const v = Number(s.replace(',', '.')); return Number.isFinite(v) ? v : undefined; };
const direction = (name: string, power: boolean): PackPort['direction'] => (/out|thru|through|link/i.test(name) ? 'out' : power && /loop/i.test(name) ? 'out' : 'in');

/** Liczba kanałów trybu = największy offset (bajty) w kanałach pierwszego DMXBreak. */
function modeChannels(mode: XmlEl): number {
  let max = 0;
  for (const ch of findAll(mode, 'DMXChannel')) {
    if ((ch.attrs.DMXBreak ?? '1') !== '1') continue;
    for (const o of (ch.attrs.Offset ?? '').split(',')) { const v = Number(o); if (Number.isInteger(v) && v > max) max = v; }
  }
  return max;
}

/** description.xml → urządzenie pakietu. `file` trafia do źródła i ext.gdtf. */
export function gdtfFromXml(xml: string, opts: { file?: string; taken?: Iterable<string> } = {}): GdtfImport {
  const doc = parseXml(xml), skipped: string[] = [], notes: string[] = [];
  const root = find(doc, 'GDTF'), ft = root && child(root, 'FixtureType');
  if (!root || !ft) throw new Error('To nie jest plik GDTF (brak elementu GDTF/FixtureType)');
  const manufacturer = (ft.attrs.Manufacturer ?? '').trim() || 'Nieznany producent';
  const model = (ft.attrs.LongName || ft.attrs.Name || ft.attrs.ShortName || '').trim() || 'Urządzenie GDTF';
  const fixtureTypeId = (ft.attrs.FixtureTypeID ?? '').trim();
  if (!fixtureTypeId) notes.push('Brak FixtureTypeID: eksport MVR nie wskaże jednoznacznie tej definicji.');
  for (const c of ft.children) if (IGNORED.includes(c.name)) skipped.push(c.name);

  const phys = child(ft, 'PhysicalDescriptions');
  const props = phys && child(phys, 'Properties');
  const weightKg = num(props && child(props, 'Weight')?.attrs.Value);
  // Moc: PowerConsumption (GDTF 1.1+) albo suma ElectricalPayLoad odbiorników w WiringObject (jak w StageCalc).
  let powerW: number | undefined;
  const pcs = props ? props.children.filter((c) => c.name === 'PowerConsumption') : [];
  if (pcs.length) { const s = pcs.reduce((a, c) => a + (num(c.attrs.Value) ?? 0), 0); if (s > 0) powerW = Math.round(s); }
  if (powerW === undefined) {
    const cons = findAll(ft, 'WiringObject').filter((w) => /consumer/i.test(w.attrs.ComponentType ?? ''));
    const s = cons.reduce((a, w) => a + (num(w.attrs.ElectricalPayLoad) ?? 0), 0);
    if (s > 0) powerW = Math.round(s);
  }
  if (powerW === undefined) notes.push('Brak mocy w GDTF: pobór nieznany (bilans mocy pokaże „brak danych”).');

  // Wymiary: model pierwszej geometrii najwyższego poziomu (metry → mm).
  let dimensionsMm: PackDevice['dimensionsMm'];
  const geoms = child(ft, 'Geometries'), top = geoms?.children[0], models = child(ft, 'Models');
  const m = top?.attrs.Model && models?.children.find((x) => x.name === 'Model' && x.attrs.Name === top.attrs.Model);
  if (m) {
    const w = num(m.attrs.Width), d = num(m.attrs.Length), h = num(m.attrs.Height);
    if (w && d && h && w > 0 && d > 0 && h > 0) dimensionsMm = { width: Math.round(w * 1000), depth: Math.round(d * 1000), height: Math.round(h * 1000) };
  }
  if (!dimensionsMm) notes.push('Brak wymiarów modelu: urządzenie nie trafi na plan w skali, dopóki ich nie uzupełnisz.');

  // Złącza
  const ports: PackPort[] = [], keys: string[] = [];
  const conns = phys ? findAll(phys, 'Connector') : [];
  const wiring = findAll(ft, 'WiringObject').filter((w) => w.attrs.ConnectorType && !/consumer|fuse|voltageconverter/i.test(w.attrs.ComponentType ?? ''));
  const sources = conns.length ? conns.map((c) => ({ name: c.attrs.Name ?? c.attrs.Type ?? 'Złącze', type: c.attrs.Type ?? '' }))
    : wiring.map((w) => ({ name: w.attrs.Name ?? w.attrs.ConnectorType ?? 'Złącze', type: w.attrs.ConnectorType ?? '' }));
  for (const s of sources) {
    const map = CONNECTOR_MAP.find((x) => x.re.test(s.type) || x.re.test(s.name));
    if (!map) { skipped.push(`złącze „${s.name}” (${s.type || 'typ nieznany'})`); continue; }
    const key = deviceKeyFor(s.name, keys); keys.push(key);
    ports.push({ key, label: s.name.slice(0, 40), connector: map.connector, signals: [...map.signals], direction: direction(s.name, !!map.power), ...(map.power ? { group: 'Zasilanie' } : {}) });
  }
  if (!ports.some((p) => p.signals.includes('std/dmx') || p.signals.includes('std/artnet'))) {
    ports.unshift({ key: 'dmx-in', label: 'DMX In', connector: 'std/xlr-5', signals: ['std/dmx'], direction: 'in', note: 'założone: GDTF nie opisuje złącza DMX' });
    notes.push('GDTF nie opisuje złącza DMX: dodano założone wejście DMX XLR-5 (sprawdź z urządzeniem).');
  }
  if (!ports.some((p) => p.signals.includes('std/power-ac') || p.signals.includes('std/power-dc'))) notes.push('GDTF nie opisuje złącza zasilania: dodaj je ręcznie w kreatorze urządzenia.');

  const modes: GdtfMode[] = [];
  const dm = child(ft, 'DMXModes');
  for (const md of dm?.children.filter((c) => c.name === 'DMXMode') ?? []) modes.push({ name: md.attrs.Name ?? `Tryb ${modes.length + 1}`, channels: modeChannels(md) });
  if (!modes.length) notes.push('GDTF bez trybów DMX: adresowania nie da się sprawdzić pod kątem kolizji.');

  const ext: GdtfExt = { fixtureTypeId, ...(root.attrs.DataVersion ? { dataVersion: root.attrs.DataVersion } : {}), ...(opts.file ? { file: opts.file } : {}), modes };
  const description = (ft.attrs.Description ?? '').trim();
  const device: PackDevice = {
    key: deviceKeyFor(model, opts.taken ?? []), manufacturer, model, category: 'oświetlenie', tags: ['gdtf'],
    ...(description ? { description: description.slice(0, 400) } : {}),
    ...(dimensionsMm ? { dimensionsMm } : {}), ...(weightKg !== undefined && weightKg >= 0 ? { weightKg } : {}), ...(powerW !== undefined ? { powerW } : {}),
    ports,
    source: { kind: 'datasheet', ref: `GDTF${opts.file ? ` ${opts.file}` : ''}${fixtureTypeId ? ` (FixtureTypeID ${fixtureTypeId})` : ''}`, generated: true },
    ext: { gdtf: ext },
  };
  return { device, skipped, notes };
}

/** Plik .gdtf (ZIP) → urządzenie. */
export function gdtfFromZip(bytes: Uint8Array, opts: { file?: string; taken?: Iterable<string> } = {}): GdtfImport {
  let files: Record<string, Uint8Array>;
  try { files = unzipSync(bytes, { filter: (f) => f.name === 'description.xml' }); } catch { throw new Error('Plik GDTF nie jest poprawnym archiwum ZIP'); }
  const x = files['description.xml'];
  if (!x) throw new Error('Plik GDTF nie zawiera description.xml');
  return gdtfFromXml(strFromU8(x), opts);
}

/** Pakiet użytkownika z zaimportowanych urządzeń GDTF. Licencja: warunki pliku źródłowego. */
export function gdtfPack(devices: PackDevice[], id = 'user-gdtf', version = '1.0.0'): Pack {
  return {
    format: PACK_FORMAT, id, name: 'Import GDTF', version, devices,
    license: 'Dane z plików GDTF: obowiązują warunki źródła (producent lub GDTF Share); do użytku własnego',
    description: 'Definicje wygenerowane automatycznie z plików GDTF; niezweryfikowane.',
  };
}
