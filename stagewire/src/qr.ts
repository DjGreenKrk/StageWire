// Kody QR na etykietach kabli (#18). Zawartość jest lokalna i stabilna między wersjami programu:
//   stagewire:<identyfikator projektu>/<identyfikator kabla>     np. stagewire:prj_01jf…/cbl_01jf…
// Identyfikatory to klucze z pliku projektu (nie zmieniają się przy zapisie i ponownym otwarciu). Bez adresu serwera,
// bez nazw osób i bez ścieżek z dysku: skaner (podgląd mobilny) odszukuje kabel w otwartym pliku projektu.
import qrcode from 'qrcode-generator';

export const QR_PREFIX = 'stagewire:';
const ID_RE = /^[a-z]+_[0-9a-z]+$/;

export function cableQrText(projectId: string, cableId: string): string { return `${QR_PREFIX}${projectId}/${cableId}`; }

/** Odczyt treści kodu: projekt i kabel albo undefined, gdy to nie kod StageWire. */
export function parseQr(text: string): { projectId: string; cableId: string } | undefined {
  if (!text.startsWith(QR_PREFIX)) return undefined;
  const [projectId, cableId, ...rest] = text.slice(QR_PREFIX.length).split('/');
  return !rest.length && ID_RE.test(projectId ?? '') && ID_RE.test(cableId ?? '') ? { projectId, cableId } : undefined;
}

/** Macierz modułów QR (true = ciemny), korekcja błędów M (ok. 15% uszkodzeń), wersja dobierana automatycznie. */
export function qrMatrix(text: string): boolean[][] {
  const q = qrcode(0, 'M'); q.addData(text, 'Byte'); q.make();
  const n = q.getModuleCount();
  return Array.from({ length: n }, (_, r) => Array.from({ length: n }, (_, c) => q.isDark(r, c)));
}

/**
 * Najmniejszy moduł QR, przy którym typowy skaner telefonu czyta kod z druku laserowego/termicznego: 0,4 mm.
 * Kod z ciszą 4 modułów z każdej strony ma bok (n + 8) × moduł, dla treści StageWire z identyfikatorami UUIDv7 (71 znaków: wersja 5, 37 modułów) 18 mm.
 */
export const QR_MIN_MODULE_MM = 0.4;
export const QR_QUIET = 4;
export const qrMinSideMm = (modules: number) => (modules + 2 * QR_QUIET) * QR_MIN_MODULE_MM;
