import type { Store } from '../src/store.ts';
import type { Project } from '../src/types.ts';
import { projectLoads, powerCmd, circuitsExport, isDistro, outletRatedA, outletKey, engineVersion, CALC_DISCLAIMER, PHASES, PHASE_LABEL, POWER_SIGNAL, type Phase, type LoadState } from '../src/powerCalc.ts';

/**
 * Obciążenia faz (#25) w interfejsie: menu ☰ → „Obciążenia faz…”. Fazy i prąd gniazd rozdzielnic, limit wejścia,
 * wynik wspólnego silnika greencrew_calc (L1/L2/L3, stan), odbiorniki bez danych o poborze, eksport obwodów dla GC Measurements.
 */
export interface PowerCtx {
  store: Store;
  say(m: string): void;
  saveFile(bytes: Uint8Array, base: string, ext: string): Promise<string | undefined>;
  changed(): void;
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
const STATE: Record<LoadState, [string, string]> = { ok: ['ok', '#00C853'], 'near-limit': ['blisko limitu', '#FFB300'], overloaded: ['przekroczenie', '#E53935'], 'no-limit': ['brak limitu', '#B0B0B0'] };
const st = (s: LoadState | undefined) => (s ? `<span data-state="${s}" style="color:${STATE[s][1]}">${STATE[s][0]}</span>` : '');
const a = (v: number | undefined) => (v === undefined ? '' : v.toLocaleString('pl-PL', { maximumFractionDigits: 1 }));

export function openPower(c: PowerCtx) {
  document.getElementById('powerdialog')?.remove();
  const o = document.createElement('div'); o.id = 'powerdialog';
  o.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.7);display:flex;align-items:center;justify-content:center;z-index:10';
  o.innerHTML = `<div class="dlg" style="width:980px;max-height:90vh;display:flex;flex-direction:column"><h2>Obciążenia faz</h2>
    <div class="imp">Rozdzielnice to urządzenia kategorii „zasilanie” z wyjściami zasilania (albo dodane niżej). Ustaw fazę i prąd znamionowy gniazd; odbiorniki wynikają z połączeń zasilania (z przelotkami). Prąd z poboru urządzenia przy 230 V. Obliczenia: wspólny silnik StageCalc <span id="pw-ver"></span>.</div>
    <div id="pw-body" style="flex:1;overflow:auto;margin-top:8px"></div>
    <div id="pw-notes" class="imp" style="margin-top:6px"></div>
    <div class="imp" id="pw-disclaimer" style="margin-top:6px;color:#FFB300">${esc(CALC_DISCLAIMER)}</div>
    <div class="btns"><label>Dodaj rozdzielnicę <select id="pw-add"></select></label><button id="pw-circuits">Obwody dla GC Measurements (JSON)…</button><button id="pw-close" class="primary">Zamknij</button></div></div>`;
  document.body.appendChild(o);
  o.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Escape') o.remove(); });
  const q = <T extends HTMLElement>(s: string) => o.querySelector(s) as T;
  q('#pw-ver').textContent = engineVersion();
  const run = (label: string, m: Parameters<Store['dispatch']>[1]) => { try { c.store.dispatch(label, m); c.changed(); render(); } catch (e) { c.say(String((e as Error).message)); render(); } };

  function render() {
    const p: Project = c.store.state, { result, unassignedOutlets, consumers, noPower } = projectLoads(p);
    (window as any).__lastPower = { result, unassigned: unassignedOutlets.length, noPower };
    const distros = Object.keys(p.equipment).filter((id) => isDistro(p, id)).sort((x, y) => p.equipment[x].name.localeCompare(p.equipment[y].name, 'pl'));
    if (result.error) { q('#pw-body').textContent = `Błąd obliczeń: ${result.error}`; return; }
    q('#pw-body').innerHTML = distros.length ? distros.map((id) => {
      const inst = p.equipment[id], rev = p.definitions[inst.definitionId].revisions[String(inst.definitionRevision)], d = result.distros?.[id];
      const pw = (inst as { power?: { inputLimitA?: number; outlets?: Record<string, { phase?: Phase; ratedA?: number }>; distro?: boolean } }).power;
      const outs = Object.entries(rev.ports).filter(([, x]) => x.signalKeys.includes(POWER_SIGNAL) && x.direction === 'out').sort((x, y) => x[1].order - y[1].order);
      return `<div class="pw-distro" data-id="${id}" style="border:1px solid #2A2A2A;border-radius:6px;padding:8px;margin-bottom:8px">
        <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap"><b>${esc(inst.name)}</b><span class="imp">${esc(rev.model)}</span>
          <label>Limit wejścia [A] <input class="pw-lim" type="number" min="0" step="0.1" style="width:72px" value="${pw?.inputLimitA ?? ''}" placeholder="suma"></label>
          <span>L1 ${a(d?.l1A)} A · L2 ${a(d?.l2A)} A · L3 ${a(d?.l3A)} A z ${a(d?.inputMaxCurrentA)} A</span>${st(d?.state)}
          ${pw?.distro ? '<button class="pw-undistro">Nie jest rozdzielnicą</button>' : ''}</div>
        <table class="rt" style="margin-top:6px"><thead><tr><th>Gniazdo</th><th>Faza</th><th>Prąd zn. [A]</th><th>Odbiorniki</th><th>L1</th><th>L2</th><th>L3</th><th>Stan</th></tr></thead><tbody>
        ${outs.map(([pid, x]) => {
          const key = outletKey(id, pid), r = result.outlets?.[key], ph = pw?.outlets?.[pid]?.phase, rated = outletRatedA(p, id, pid);
          const who = (consumers[key] ?? []).map((m) => p.equipment[m]?.name).filter(Boolean).join(', ');
          return `<tr data-port="${pid}"><td>${esc(inst.portOverrides?.[pid]?.label ?? x.label)}</td>
            <td><select class="pw-ph"><option value="">—</option>${PHASES.map((f) => `<option value="${f}"${f === ph ? ' selected' : ''}>${PHASE_LABEL[f]}</option>`).join('')}</select></td>
            <td><input class="pw-rated" type="number" min="0" step="0.1" style="width:64px" value="${pw?.outlets?.[pid]?.ratedA ?? ''}" placeholder="${rated || ''}"></td>
            <td>${esc(who)}</td><td>${a(r?.l1A)}</td><td>${a(r?.l2A)}</td><td>${a(r?.l3A)}</td><td>${ph ? st(r?.state) : '<span class="imp">faza nieustawiona</span>'}</td></tr>`;
        }).join('')}</tbody></table></div>`;
    }).join('') : '<div class="imp">Brak rozdzielnic. Dodaj urządzenie z kategorii „zasilanie” albo wybierz urządzenie z wyjściami zasilania w „Dodaj rozdzielnicę”.</div>';
    const notes: string[] = [];
    if (unassignedOutlets.length) notes.push(`Gniazda z odbiornikami bez ustawionej fazy (pominięte w obliczeniach): ${unassignedOutlets.map((u) => `${p.equipment[u.instId].name} ${u.label}`).join(', ')}.`);
    if (noPower.length) notes.push(`Odbiorniki bez danych o poborze (bez danych, nie 0 W): ${noPower.map((m) => p.equipment[m].name).join(', ')}.`);
    if (result.totals) notes.push(`Razem odbiorniki na gniazdach z fazą: ${a(result.totals.powerW)} W, ${a(result.totals.currentA)} A.`);
    q('#pw-notes').textContent = notes.join(' ');
    // kandydaci na rozdzielnice: urządzenia z wyjściami zasilania, nie rozpoznane automatycznie
    const cand = Object.keys(p.equipment).filter((id) => !isDistro(p, id) && Object.values(p.definitions[p.equipment[id].definitionId].revisions[String(p.equipment[id].definitionRevision)].ports).some((x) => x.signalKeys.includes(POWER_SIGNAL) && x.direction === 'out'));
    q('#pw-add').innerHTML = `<option value="">—</option>${cand.map((id) => `<option value="${id}">${esc(p.equipment[id].name)}</option>`).join('')}`;
    for (const box of o.querySelectorAll<HTMLElement>('.pw-distro')) {
      const id = box.dataset.id!;
      const lim = box.querySelector('.pw-lim') as HTMLInputElement;
      lim.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') lim.blur(); });
      lim.addEventListener('change', () => run('Limit wejścia', powerCmd.setDistro(id, { inputLimitA: lim.value === '' ? null : Number(lim.value) })));
      box.querySelector('.pw-undistro')?.addEventListener('click', () => run('Nie jest rozdzielnicą', powerCmd.setDistro(id, { distro: null })));
      for (const tr of box.querySelectorAll<HTMLElement>('tr[data-port]')) {
        const pid = tr.dataset.port!, ph = tr.querySelector('.pw-ph') as HTMLSelectElement, rt = tr.querySelector('.pw-rated') as HTMLInputElement;
        ph.addEventListener('change', () => run('Faza gniazda', powerCmd.setOutlet(id, pid, { phase: (ph.value || null) as Phase | null })));
        rt.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') rt.blur(); });
        rt.addEventListener('change', () => run('Prąd gniazda', powerCmd.setOutlet(id, pid, { ratedA: rt.value === '' ? null : Number(rt.value) })));
      }
    }
  }
  q('#pw-add').addEventListener('change', () => { const id = q<HTMLSelectElement>('#pw-add').value; if (id) run('Rozdzielnica', powerCmd.setDistro(id, { distro: true })); });
  q('#pw-close').addEventListener('click', () => o.remove());
  q('#pw-circuits').addEventListener('click', async () => {
    const e = circuitsExport(c.store.state); (window as any).__lastCircuits = e;
    const n = await c.saveFile(new TextEncoder().encode(JSON.stringify(e, null, 2) + '\n'), 'obwody', 'json'); if (n) c.say(`Zapisano ${n}: ${e.circuits.length} obwodów`);
  });
  render();
}
