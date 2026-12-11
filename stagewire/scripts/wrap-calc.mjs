// Opakowuje przypięty silnik greencrew_calc.js (dart compile js) w moduł ES bez globali i bez eval (CSP Tauri: script-src 'self').
// Treść silnika zostaje bajt w bajt; test calcEngine sprawdza SHA-256 osadzonej treści względem greencrew_calc.json.
// Uruchomienie po podmianie silnika: node scripts/wrap-calc.mjs
import { readFileSync, writeFileSync } from 'node:fs';
const dir = new URL('../vendor/greencrew-calc/', import.meta.url);
const src = readFileSync(new URL('greencrew_calc.js', dir), 'utf8');
const meta = JSON.parse(readFileSync(new URL('greencrew_calc.json', dir), 'utf8'));
const BEGIN = '/* greencrew_calc.js BEGIN */\n', END = '\n/* greencrew_calc.js END */\n';
const out = `// Wygenerowane przez scripts/wrap-calc.mjs z greencrew_calc.js ${meta.engineVersion} (sha256 ${meta.sha256}). Nie edytować.\n` +
  `const scope = {};\n(function (self, globalThis) {\n${BEGIN}${src}${END}}).call(scope, scope, scope);\n` +
  `export const greencrewCalc = scope.greencrewCalc;\nexport const greencrewCalcVersion = scope.greencrewCalcVersion;\n`;
writeFileSync(new URL('greencrew_calc.mjs', dir), out);
console.log(`Zapisano vendor/greencrew-calc/greencrew_calc.mjs (silnik ${meta.engineVersion})`);
