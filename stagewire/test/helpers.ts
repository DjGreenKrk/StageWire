import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Project } from '../src/types.ts';
import { migrateProject } from '../src/migrations.ts';

/** Plik z korpusu podniesiony do bieżącej wersji formatu (tak jak przy otwarciu). Surowe pliki starszych wersji sprawdza test korpusu w migrations.test.ts. */
export function fixture(name: string): Project {
  return migrateProject(JSON.parse(readFileSync(fileURLToPath(new URL(`../fixtures/${name}`, import.meta.url)), 'utf8'))).json;
}

export const FIXTURES = ['conference-mini.json', 'revisions-two.json', 'medium-variants.json', 'dmx-mini.json', 'lengths.json', 'floors-rooms.json'];
export const clone = <T>(o: T): T => JSON.parse(JSON.stringify(o));
