import { readFileSync, writeFileSync } from 'node:fs';
import type { Project } from './types.ts';
import { openProject, packProject, schemaErrors } from './format.ts';
import { checkInvariants } from './invariants.ts';
import { validate } from './validation.ts';
import { cableList, patchList, toCsv } from './reports.ts';
import { cableLabels, cableLabelsCsv } from './cableLabels.ts';
import { cableLabelsPdf } from './cableLabelsPdf.ts';
import { mobileViewerHtml } from './mobileViewer.ts';
import { mvrExport, readMvr, unsupportedText } from './mvr.ts';
import { gdtfFromZip, gdtfPack } from './gdtf.ts';
import { basename } from 'node:path';
import { diffProjects, diffText, diffCsv, diffPdf } from './projectDiff.ts';
import { traceSignal, traceText, hopName, fmtLen, END_LABEL } from './signalTrace.ts';
import { readdirSync, statSync, existsSync } from 'node:fs';
import { validatePack, sourceTrust, TRUST_LABEL, PACK_FORMAT, type Pack } from './pack.ts';
import { starterRegistries, installPack } from './catalog/index.ts';
import { diffPacks } from './packDiff.ts';

function load(path: string): Project {
  const bytes = readFileSync(path);
  if (path.endsWith('.json')) {
    const json = JSON.parse(bytes.toString('utf8'));
    const errs = schemaErrors(json);
    if (errs.length) { console.error('Błędy schematu:\n' + errs.join('\n')); process.exit(2); }
    return json;
  }
  const r = openProject(new Uint8Array(bytes));
  if (r.status === 'newer-major') { console.error(`Plik w nowszym formacie ${r.manifest.formatVersion}: tylko metadane, bez zapisu i migracji.`); process.exit(3); }
  if (r.status === 'error') { console.error(r.errors.join('\n')); process.exit(2); }
  return r.project;
}

const [cmd, ...args] = process.argv.slice(2);
const file = args.find((a) => !a.startsWith('--'));

if (cmd === 'validate' && file) {
  const p = load(file);
  const inv = checkInvariants(p);
  if (inv.length) { console.error('NARUSZENIA NIEZMIENNIKÓW:\n' + inv.join('\n')); process.exit(1); }
  const issues = validate(p);
  for (const i of issues) console.log(`${i.level.toUpperCase().padEnd(7)} ${i.ruleId} ${i.subject}: ${i.message}`);
  const c = (l: string) => issues.filter((i) => i.level === l).length;
  console.log(`\n${c('error')} błędów, ${c('warning')} ostrzeżeń, ${c('info')} informacji. Niezmienniki: OK.`);
} else if (cmd === 'report' && args[0] === 'cables' && args[1]) {
  const p = load(args[1]);
  const rows = args.includes('--patch') ? patchList(p) : cableList(p);
  if (args.includes('--csv')) process.stdout.write(toCsv(rows));
  else console.table(rows);
} else if (cmd === 'report' && args[0] === 'labels' && args[1]) {
  // etykiety kabli: CSV na stdout albo PDF do pliku (--pdf <plik>), --sheet <układ>, --one = jedna etykieta na kabel
  const p = load(args[1]);
  const opt = (name: string) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
  const perEnd = !args.includes('--one'), pdfOut = opt('--pdf');
  if (pdfOut) {
    const font = (f: string) => new Uint8Array(readFileSync(new URL(`../node_modules/@fontsource/roboto/files/${f}`, import.meta.url)));
    const r = await cableLabelsPdf(p, { fonts: { latin: font('roboto-latin-400-normal.woff'), latinExt: font('roboto-latin-ext-400-normal.woff') }, projectName: p.name ?? 'Projekt', sheet: opt('--sheet'), perEnd });
    writeFileSync(pdfOut, r.bytes);
    console.log(`Zapisano ${pdfOut}: ${r.labels} etykiet, ${r.pages} str.`);
    if (r.unnumbered) console.warn(`Uwaga: ${r.unnumbered} kabli bez numeru pominięto (nadaj numery: „Ponumeruj brakujące” na liście kabli).`);
  } else {
    const set = cableLabels(p, { perEnd });
    process.stdout.write(cableLabelsCsv(set));
    if (set.unnumbered) console.error(`Uwaga: ${set.unnumbered} kabli bez numeru pominięto.`);
  }
} else if (cmd === 'mobile' && args[0] && args[1]) {
  // Podgląd mobilny: cli mobile <plik> <wyjście.html> — jeden plik HTML do odczytu na telefonie (z dekoderem jsQR do zdjęć etykiet)
  const p = load(args[0]);
  const jsqr = readFileSync(new URL('../node_modules/jsqr/dist/jsQR.js', import.meta.url), 'utf8');
  writeFileSync(args[1], mobileViewerHtml(p, { jsqr })); console.log(`Zapisano ${args[1]}`);
} else if (cmd === 'mvr' && args[0] === 'export' && args[1] && args[2]) {
  // MVR: cli mvr export <plik> <wyjście.mvr> — oprawy z GDTF lub adresem DMX, ustawione na planie
  const { bytes, report } = mvrExport(load(args[1]));
  writeFileSync(args[2], bytes);
  console.log(`Zapisano ${args[2]}: ${report.exported} opraw.`);
  for (const s of report.skipped) console.log(`Pominięto ${s.name}: ${s.reason}`);
} else if (cmd === 'mvr' && args[0] === 'info' && args[1]) {
  // MVR: cli mvr info <plik.mvr> — oprawy, dołączone GDTF i elementy nieobsługiwane
  const sc = readMvr(new Uint8Array(readFileSync(args[1])));
  console.table(sc.fixtures.map((f) => ({ nazwa: f.name, id: f.fixtureId, gdtf: f.gdtfSpec, tryb: f.gdtfMode, adres: f.address ? `${f.address.universe}.${f.address.address}` : '', x: f.x, y: f.y, z: f.z, obrot: f.deg })));
  console.log(`Pliki GDTF w archiwum: ${Object.keys(sc.gdtf).join(', ') || 'brak'}`);
  if (sc.unsupported.length) console.log(`Nieobsługiwane elementy (pominięte): ${unsupportedText(sc)}`);
  for (const pr of sc.problems) console.log(`Uwaga: ${pr}`);
} else if (cmd === 'gdtf' && args.length >= 2) {
  // GDTF: cli gdtf <plik.gdtf…> <wyjście.swpack.json> — pakiet użytkownika z definicjami (dane wygenerowane, niezweryfikowane)
  const out = args[args.length - 1], taken: string[] = [], devices = [];
  for (const f of args.slice(0, -1)) {
    const g = gdtfFromZip(new Uint8Array(readFileSync(f)), { file: basename(f), taken });
    taken.push(g.device.key); devices.push(g.device);
    console.log(`${basename(f)} → ${g.device.manufacturer} ${g.device.model} (${g.device.ports.length} portów)`);
    for (const n of g.notes) console.log(`  uwaga: ${n}`);
    if (g.skipped.length) console.log(`  pominięto: ${g.skipped.join(', ')}`);
  }
  const rep = validatePack(gdtfPack(devices), starterRegistries);
  if (rep.errors.length) { console.error(rep.errors.join('\n')); process.exit(1); }
  writeFileSync(out, JSON.stringify(rep.pack, null, 2) + '\n'); console.log(`Zapisano pakiet ${out}`);
} else if (cmd === 'diff' && args[0] && args[1]) {
  // Rewizje projektu: cli diff <stary> <nowy> [--csv] [--pdf <wyjście.pdf>]; pliki .json w starszym formacie są migrowane
  const raw = (path: string): unknown => {
    const bytes = readFileSync(path);
    if (path.endsWith('.json')) return JSON.parse(bytes.toString('utf8'));
    const r = openProject(new Uint8Array(bytes));
    if (r.status !== 'ok') { console.error(r.status === 'error' ? r.errors.join('\n') : `Plik w nowszym formacie ${r.manifest.formatVersion}`); process.exit(2); }
    return r.project;
  };
  const d = diffProjects(raw(args[0]), raw(args[1]));
  const pi = args.indexOf('--pdf');
  if (pi >= 0 && args[pi + 1]) {
    const font = (f: string) => new Uint8Array(readFileSync(new URL(`../node_modules/@fontsource/roboto/files/${f}`, import.meta.url)));
    const r = await diffPdf(d, { fonts: { latin: font('roboto-latin-400-normal.woff'), latinExt: font('roboto-latin-ext-400-normal.woff') }, date: new Date().toISOString().slice(0, 10) });
    writeFileSync(args[pi + 1], r.bytes); console.log(`Zapisano ${args[pi + 1]} (${r.pages} str.)`);
  } else console.log(args.includes('--csv') ? diffCsv(d) : diffText(d));
  process.exit(d.changes.length ? 1 : 0);
} else if (cmd === 'trace' && args[0] && args[1] && args[2]) {
  // Signal Trace: cli trace <plik> <urządzenie> <port> [--active]; urządzenie i port po identyfikatorze albo nazwie/etykiecie
  const p = load(args[0]);
  const iid = p.equipment[args[1]] ? args[1] : Object.keys(p.equipment).find((id) => p.equipment[id].name === args[1]);
  if (!iid) { console.error(`Nie ma urządzenia: ${args[1]}`); process.exit(1); }
  const inst = p.equipment[iid], ports = p.definitions[inst.definitionId].revisions[String(inst.definitionRevision)].ports;
  const pid = ports[args[2]] ? args[2] : Object.keys(ports).find((id) => ports[id].label === args[2]);
  if (!pid) { console.error(`Urządzenie ${inst.name} nie ma portu: ${args[2]}`); process.exit(1); }
  const t = traceSignal(p, { instanceId: iid, portId: pid }, { throughActive: args.includes('--active') });
  console.log(traceText(p, t).join('\n'));
  console.log('\nKońce toru:');
  for (const e of t.ends) console.log(`  ${hopName(p, t.hops[e.hop].ref)}: ${END_LABEL[e.kind]}${e.uncertain ? ' (tor niepewny)' : ''}${e.segments ? `, ${fmtLen(e)}` : ''}`);
} else if (cmd === 'pack' && args[0] && args[1]) {
  const p = load(args[0]);
  writeFileSync(args[1], packProject(p));
  console.log('Zapisano ' + args[1]);
} else if (cmd === 'packs' && args[0] === 'validate' && args[1]) {
  // pakiety z jednego katalogu są instalowane po kolei tak jak w programie: wykrywamy konflikty rejestrów i identyfikatorów między nimi;
  // pakiety zależne od rejestrów z innych plików czekają na kolejne przebiegi
  const target = args[1], files = statSync(target).isDirectory() ? readdirSync(target).filter((f) => f.toLowerCase().endsWith('.swpack.json')).sort().map((f) => `${target}/${f}`) : [target];
  const pending = files.map((f) => { try { return { f, raw: JSON.parse(readFileSync(f, 'utf8')) as unknown, parse: '' }; } catch (e) { return { f, raw: undefined as unknown, parse: String((e as Error).message) }; } });
  let bad = 0, devices = 0, unverified = 0;
  const done = new Set<string>(), last = new Map<string, string[]>();
  for (let pass = 0; pass <= pending.length; pass++) {
    let progress = false;
    for (const r of pending) {
      if (done.has(r.f) || r.raw === undefined) continue;
      const plan = installPack(r.raw);
      if (plan.errors.length && plan.errors[0].startsWith('Brakujące wpisy rejestrów') && pass < pending.length) { last.set(r.f, plan.errors); continue; }
      done.add(r.f); progress = true;
      for (const w of plan.warnings) console.warn(`  uwaga ${r.f}: ${w}`);
      if (plan.errors.length) { bad++; console.error(`✗ ${r.f}`); for (const e of plan.errors) console.error(`    ${e}`); }
      else { const pk = plan.pack!; devices += pk.devices.length; unverified += pk.devices.filter((d) => sourceTrust(d.source) === 'unverified').length; console.log(`✓ ${r.f}: ${pk.id} ${pk.version}, ${pk.devices.length} urządzeń${plan.newRegistries.length ? `, nowe rejestry: ${plan.newRegistries.length}` : ''}`); }
    }
    if (!progress) break;
  }
  for (const r of pending) if (r.raw === undefined) { console.error(`✗ ${r.f}: nie jest poprawnym JSON (${r.parse})`); bad++; }
  console.log(`
${files.length} plików, ${devices} urządzeń, ${unverified} niezweryfikowanych, ${bad} z błędami.`);
  process.exit(bad ? 1 : 0);
} else if (cmd === 'packs' && args[0] === 'new' && args[1] && args[2]) {
  if (existsSync(args[2])) { console.error('Plik już istnieje: ' + args[2]); process.exit(1); }
  const skeleton: Pack = {
    format: PACK_FORMAT, id: args[1], name: 'Nazwa pakietu', version: '1.0.0', author: '', license: 'własne (do użytku wewnętrznego)', description: 'Krótki opis pakietu.',
    registries: {},
    devices: [{
      key: 'przykladowe-urzadzenie', manufacturer: 'Producent', model: 'Model', category: 'wideo / konwertery', tags: [], description: 'Opis własnymi słowami (do 400 znaków).',
      dimensionsMm: { width: 100, depth: 80, height: 25 },
      ports: [
        { key: 'sdi-in', label: 'SDI IN', connector: 'std/bnc-75', signals: ['std/sdi-3g'], direction: 'in' },
        { key: 'hdmi-out', label: 'HDMI OUT', connector: 'std/hdmi-a', signals: ['std/hdmi'], direction: 'out' },
      ],
      source: { kind: 'datasheet', ref: 'Nazwa i wersja dokumentu producenta', verified: new Date().toISOString().slice(0, 10) },
    }],
  changelog: [{ version: '1.0.0', date: new Date().toISOString().slice(0, 10), changes: ['Pierwsza wersja pakietu.'] }],
  };
  writeFileSync(args[2], JSON.stringify(skeleton, null, 2) + '\n'); console.log('Utworzono szkielet pakietu: ' + args[2]);
} else if (cmd === 'packs' && args[0] === 'diff' && args[1] && args[2]) {
  // porównanie dwóch wersji pakietu: zmiany, wymagane podniesienie wersji, changelog; kod wyjścia 1 przy problemach
  const [a, b] = [args[1], args[2]].map((f) => JSON.parse(readFileSync(f, 'utf8')) as Pack);
  const df = diffPacks(a, b);
  console.log(`${a.id}: ${a.version} → ${b.version} (zmiana ${df.actual}, wymagana co najmniej ${df.required})`);
  for (const [label, list] of [['dodane urządzenia', df.added], ['usunięte urządzenia', df.removed], ['zmienione urządzenia', df.changed], ['nowe porty', df.addedPorts], ['zmiany łamiące zgodność', df.breaking]] as const) if (list.length) console.log(`  ${label}: ${list.join(', ')}`);
  const entry = b.changelog?.find((c) => c.version === b.version);
  if (entry) { console.log(`  changelog ${entry.version}${entry.date ? ` (${entry.date})` : ''}:`); for (const c of entry.changes) console.log(`    - ${c}`); }
  for (const pr of df.problems) console.error(`✗ ${pr}`);
  if (!df.problems.length) console.log('✓ wersja i changelog zgodne ze zmianami');
  process.exit(df.problems.length ? 1 : 0);
} else if (cmd === 'packs' && args[0] === 'list' && args[1]) {
  const rep = validatePack(JSON.parse(readFileSync(args[1], 'utf8')), starterRegistries);
  if (!rep.pack) { console.error(rep.errors.join('\n')); process.exit(1); }
  console.table(rep.pack.devices.map((d) => ({ klucz: d.key, producent: d.manufacturer, model: d.model, kategoria: d.category, porty: d.ports.length, zrodlo: d.source.kind, dane: TRUST_LABEL[sourceTrust(d.source)] })));
} else {
  console.error('Użycie:\n  cli validate <plik.json|.stagewire>\n  cli report cables <plik> [--csv] [--patch]\n  cli report labels <plik> [--pdf <wyjście.pdf>] [--sheet a4-3x8|a4-2x7|avery-l7160|avery-l7165] [--one]   (etykiety kabli: CSV na stdout albo PDF)\n  cli trace <plik> <urządzenie> <port> [--active]   (Signal Trace: tor sygnału od portu)\n  cli mobile <plik> <wyjście.html>   (podgląd mobilny: jeden plik HTML, tylko odczyt, skaner QR)\n  cli diff <stary> <nowy> [--csv] [--pdf <wyjście.pdf>]   (raport zmian między wersjami projektu; kod wyjścia 1 = są zmiany)\n  cli mvr export <plik> <wyjście.mvr> | cli mvr info <plik.mvr>   (scena MVR: oprawy, położenie, adresy DMX)\n  cli gdtf <plik.gdtf…> <wyjście.swpack.json>   (definicje urządzeń z plików GDTF)\n  cli pack <plik.json> <wyjście.stagewire>\n  cli packs validate <plik.swpack.json|katalog>   (walidacja pakietów urządzeń)\n  cli packs new <id-pakietu> <plik.swpack.json>   (szkielet nowego pakietu)\n  cli packs list <plik.swpack.json>\n  cli packs diff <stary.swpack.json> <nowy.swpack.json>   (zmiany, wymagana wersja, changelog)');
  process.exit(64);
}
