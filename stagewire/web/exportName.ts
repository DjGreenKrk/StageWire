// Nazwy plików eksportu: „<projekt>-<rodzaj>[-<obiekt>].<rozszerzenie>”, bez znaków niedozwolonych w nazwach plików.
const clean = (s: string) => s.replace(/[\/:*?"<>|\x00-\x1f]+/g, '-').replace(/\s+/g, ' ').trim().replace(/^[-. ]+|[-. ]+$/g, '');
export function exportName(project: string | undefined, kind: string, object: string | undefined, ext: string): string {
  const parts = [project || 'projekt', kind, object].map((x) => (x ? clean(x) : '')).filter(Boolean);
  return `${exportDirPrefix()}${parts.join('-')}.${ext}`;
}

// Folder eksportu: ostatni zapisany eksport albo folder projektu, żeby okno zapisu nie startowało w przypadkowym folderze systemowym.
let dir: string | undefined;
const parent = (file: string): string | undefined => { const i = Math.max(file.lastIndexOf('/'), file.lastIndexOf('\\')); return i > 0 ? file.slice(0, i + 1) : undefined; };
/** Zapamiętuje folder pliku (projektu po otwarciu/zapisie albo właśnie zapisanego eksportu). */
export function rememberDir(file: string | null | undefined): void { const d = file ? parent(file) : undefined; if (d) dir = d; }
export const exportDirPrefix = (): string => dir ?? '';
