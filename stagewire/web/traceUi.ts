import type { Store } from '../src/store.ts';
import type { PortRef } from '../src/types.ts';
import { traceSignal, hopName, fmtLen, HOP_LABEL, END_LABEL, type Trace } from '../src/signalTrace.ts';

/** Okno Signal Trace: wybór portu, lista odcinków toru, końce z długościami, podświetlenie na schemacie i planie. */
export interface TraceCtx {
  store: Store;
  say: (s: string) => void;
  /** Ustawia podświetlenie (undefined = wyłącz); wywoływane też po zamknięciu okna, jeśli podświetlenia nie zostawiono. */
  highlight: (t: Trace | undefined) => void;
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
const END_COLOR: Record<string, string> = { receiver: '#00C853', active: '#FFD54F', open: '#E53935', conditional: '#FFD54F', cycle: '#E53935' };

export function openTrace(c: TraceCtx, instanceId: string, portId?: string) {
  const { store } = c, S = () => store.state;
  document.getElementById('tracedialog')?.remove();
  const inst = S().equipment[instanceId]; if (!inst) return;
  const rev = S().definitions[inst.definitionId].revisions[String(inst.definitionRevision)];
  const ports = Object.entries(rev.ports).sort((a, b) => a[1].order - b[1].order);
  if (!ports.length) { c.say('Urządzenie nie ma portów'); return; }
  const used = new Set(Object.values(S().connections).flatMap((x) => [x.from, x.to]).filter((r) => r.instanceId === instanceId).map((r) => r.portId));
  portId = portId && rev.ports[portId] ? portId : (ports.find(([id, p]) => used.has(id) && p.direction === 'out') ?? ports.find(([id]) => used.has(id)) ?? ports[0])[0];

  const o = document.createElement('div'); o.id = 'tracedialog';
  o.style.cssText = 'position:fixed;right:12px;top:40px;bottom:12px;width:520px;display:flex;z-index:10';
  o.innerHTML = `<div class="dlg" style="width:100%;display:flex;flex-direction:column;max-height:100%;box-sizing:border-box"><h2>Signal Trace: ${esc(inst.name)}</h2>
    <label>Port<select id="tr-port" style="display:block;width:100%;margin:4px 0 8px">${ports.map(([id, p]) => `<option value="${id}"${id === portId ? ' selected' : ''}>${esc(p.label)}${used.has(id) ? '' : ' (wolny)'}</option>`).join('')}</select></label>
    <label class="chk"><input id="tr-active" type="checkbox"> Prowadź tor dalej przez urządzenia aktywne (założenie: wszystkie podłączone wyjścia)</label>
    <div id="tr-sum" class="imp" style="margin:8px 0"></div>
    <div class="rwrap" style="flex:1;min-height:80px"><table class="rt"><thead><tr><th>Odbiornik / koniec</th><th>Długość</th><th>Stan</th></tr></thead><tbody id="tr-ends"></tbody></table></div>
    <details open style="margin:8px 0;flex:1;min-height:80px;overflow:auto"><summary>Odcinki toru</summary><pre id="tr-hops" style="white-space:pre-wrap;font-size:12px;margin:6px 0"></pre></details>
    <div class="btns"><button id="tr-off">Wyłącz podświetlenie</button><button id="tr-close" class="primary">Zamknij</button></div></div>`;
  document.body.appendChild(o);
  const q = <T extends HTMLElement>(s: string) => o.querySelector(s) as T;
  o.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Escape') close(); });

  let t: Trace | undefined;
  function run() {
    const start: PortRef = { instanceId, portId: q<HTMLSelectElement>('#tr-port').value };
    t = traceSignal(S(), start, { throughActive: q<HTMLInputElement>('#tr-active').checked });
    const endOf = new Map(t.ends.map((e) => [e.hop, e] as const));
    q('#tr-ends').innerHTML = t.ends.length ? t.ends.map((e) => `<tr data-end="${e.kind}"><td>${esc(hopName(S(), t!.hops[e.hop].ref))}</td><td>${e.segments ? esc(fmtLen(e)) : '—'}</td><td style="color:${END_COLOR[e.kind]}">${END_LABEL[e.kind]}${e.uncertain ? ' · tor niepewny' : ''}</td></tr>`).join('')
      : '<tr><td colspan="3">Brak</td></tr>';
    q('#tr-hops').textContent = t.hops.map((h, i) => {
      const e = endOf.get(i), num = h.connectionId ? S().cables[S().connections[h.connectionId]?.cableId ?? '']?.number : undefined;
      return `${'  '.repeat(h.depth)}${h.kind === 'start' ? '●' : '→'} ${hopName(S(), h.ref)} · ${HOP_LABEL[h.kind]}${num ? ` ${num}` : ''}${e ? `  ⇒ ${END_LABEL[e.kind]}` : ''}`;
    }).join('\n');
    const rx = t.ends.filter((e) => e.kind === 'receiver').length;
    q('#tr-sum').innerHTML = `Odcinków: <b>${t.connections.length}</b> · urządzeń: <b>${t.instances.length}</b> · odbiorników: <b>${rx}</b> · rozgałęzień: <b>${t.branches}</b>${t.ends.some((e) => e.kind === 'cycle') ? ' · <b style="color:#E53935">wykryto cykl</b>' : ''}${t.truncated ? ' · <b class="warn">przerwano (limit kroków)</b>' : ''}`;
    c.highlight(t);
  }
  const close = () => { o.remove(); };
  q('#tr-port').addEventListener('change', run);
  q('#tr-active').addEventListener('change', run);
  q('#tr-off').addEventListener('click', () => { c.highlight(undefined); c.say('Wyłączono podświetlenie toru'); });
  q('#tr-close').addEventListener('click', close);
  run();
  q<HTMLSelectElement>('#tr-port').focus();
}
