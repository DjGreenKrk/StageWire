// Minimalny parser XML dla plików GDTF i MVR (description.xml, GeneralSceneDescription.xml): elementy, atrybuty, tekst.
// Bez DTD i przestrzeni nazw; działa tak samo w przeglądarce, Tauri i Node (testy, CLI), bez zależności.

export interface XmlEl { name: string; attrs: Record<string, string>; children: XmlEl[]; text: string }

const ENT: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const decode = (s: string) => s.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (_, e: string) => (e[0] === '#' ? String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)) : ENT[e.toLowerCase()]));
export const xmlEsc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export function parseXml(src: string): XmlEl {
  const root: XmlEl = { name: '#document', attrs: {}, children: [], text: '' }, stack = [root];
  let i = src.charCodeAt(0) === 0xfeff ? 1 : 0;
  const attrRe = /([^\s=/>]+)\s*=\s*("([^"]*)"|'([^']*)')/g;
  while (i < src.length) {
    const lt = src.indexOf('<', i);
    if (lt < 0) break;
    if (lt > i) stack[stack.length - 1].text += decode(src.slice(i, lt));
    if (src.startsWith('<!--', lt)) { const e = src.indexOf('-->', lt); i = e < 0 ? src.length : e + 3; continue; }
    if (src.startsWith('<![CDATA[', lt)) { const e = src.indexOf(']]>', lt); stack[stack.length - 1].text += src.slice(lt + 9, e < 0 ? src.length : e); i = e < 0 ? src.length : e + 3; continue; }
    if (src.startsWith('<?', lt) || src.startsWith('<!', lt)) { const e = src.indexOf('>', lt); i = e < 0 ? src.length : e + 1; continue; }
    const gt = src.indexOf('>', lt); if (gt < 0) throw new Error('Niezamknięty znacznik XML');
    const body = src.slice(lt + 1, gt);
    if (body[0] === '/') {
      const name = body.slice(1).trim();
      if (stack.length < 2 || stack[stack.length - 1].name !== name) throw new Error(`Niezgodny znacznik zamykający </${name}>`);
      stack.pop(); i = gt + 1; continue;
    }
    const self = body.endsWith('/'), inner = self ? body.slice(0, -1) : body;
    const m = /^([^\s/>]+)/.exec(inner); if (!m) throw new Error('Pusty znacznik XML');
    const el: XmlEl = { name: m[1], attrs: {}, children: [], text: '' };
    attrRe.lastIndex = m[1].length; let a: RegExpExecArray | null;
    while ((a = attrRe.exec(inner))) el.attrs[a[1]] = decode(a[3] ?? a[4] ?? '');
    stack[stack.length - 1].children.push(el);
    if (!self) stack.push(el);
    i = gt + 1;
  }
  if (stack.length !== 1) throw new Error(`Niezamknięty element <${stack[stack.length - 1].name}>`);
  return root;
}

/** Pierwszy element o nazwie (w głąb). */
export function find(el: XmlEl, name: string): XmlEl | undefined {
  for (const c of el.children) { if (c.name === name) return c; const f = find(c, name); if (f) return f; }
  return undefined;
}
/** Wszystkie elementy o nazwie (w głąb, w kolejności dokumentu). */
export function findAll(el: XmlEl, name: string, out: XmlEl[] = []): XmlEl[] {
  for (const c of el.children) { if (c.name === name) out.push(c); findAll(c, name, out); }
  return out;
}
export const child = (el: XmlEl, name: string) => el.children.find((c) => c.name === name);
/** Nazwy wszystkich elementów w poddrzewie (do raportu elementów nieobsługiwanych). */
export function names(el: XmlEl, out = new Map<string, number>()): Map<string, number> {
  for (const c of el.children) { out.set(c.name, (out.get(c.name) ?? 0) + 1); names(c, out); }
  return out;
}
