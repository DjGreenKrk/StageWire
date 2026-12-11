// Okno „Sale i piętra” (ADR-067): piętra i sale (także bez obrysu) oraz przypisywanie urządzeń, racków i szaf do sal bez planu.
// Obiekt stojący na planie przenosi się na planie; obiekt w szafie lub racku ma lokalizację obudowy.
import { CommandError, type Store } from '../src/store.ts';
import type { DiagramView } from '../src/render/drawlist.ts';
import { floorCmd, floorsOf } from '../src/floors.ts';
import { plan, hasOutline } from '../src/plan.ts';
import { locationOf, enclosureOf, ownPlacementSpace, locationLabel, floorTag } from '../src/location.ts';
import { placeBesideRoom, moveToRoom } from '../src/roomFrames.ts';
import { newId } from '../src/ids.ts';

export interface RoomsUiCtx { store: Store; say(m: string): void; changed(): void; view(): DiagramView }
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');

/** Lista sal pogrupowana wg pięter (do <select>), z pozycją „Bez sali”. */
export function roomOptions(store: Store, selected?: string): string {
  const p = store.state, rooms = Object.entries<any>(p.spaces ?? {}), byName = (a: [string, any], b: [string, any]) => String(a[1].name).localeCompare(String(b[1].name), 'pl', { numeric: true });
  const opt = ([id, s]: [string, any]) => `<option value="${id}"${id === selected ? ' selected' : ''}>${esc(s.name)}</option>`;
  const fl = floorsOf(p).map(([fid, f]) => { const rs = rooms.filter(([, s]) => s.floorId === fid).sort(byName); return rs.length ? `<optgroup label="${esc(f.name)}">${rs.map(opt).join('')}</optgroup>` : ''; }).join('');
  const none = rooms.filter(([, s]) => !s.floorId || !p.floors?.[s.floorId]).sort(byName);
  return `<option value=""${selected ? '' : ' selected'}>Bez sali</option>${fl}${none.length ? `<optgroup label="Bez piętra">${none.map(opt).join('')}</optgroup>` : ''}`;
}

/** Dlaczego obiektu nie da się przypisać tutaj (stoi na planie albo w obudowie); undefined = można. */
export function lockedReason(store: Store, id: string): string | undefined {
  const p = store.state;
  if (ownPlacementSpace(p, id)) return 'Stoi na planie: przenieś na planie';
  const enc = enclosureOf(p, id); if (!enc) return undefined;
  const name = (enc.kind === 'cabinet' ? p.cabinets?.[enc.id] : p.racks?.[enc.id])?.name ?? enc.id;
  return `W ${enc.kind === 'cabinet' ? 'szafie' : 'racku'} ${name}: lokalizacja ${enc.kind === 'cabinet' ? 'szafy' : 'racka'}`;
}

export function createRoomsUi(c: RoomsUiCtx) {
  const { store } = c;
  let filter = '';
  const checked = new Set<string>();
  function open() {
    document.getElementById('roomsdialog')?.remove();
    const o = document.createElement('div'); o.id = 'roomsdialog';
    o.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.7);display:flex;align-items:flex-start;justify-content:center;padding-top:5vh;z-index:10'; // u góry: okno rośnie w dół, przyciski nie skaczą
    o.innerHTML = `<div class="dlg" style="width:900px;max-height:90vh;display:flex;flex-direction:column"><h2>Sale i piętra</h2>
      <p class="imp">Sala może istnieć bez obrysu: przypisz do niej urządzenia, racki i szafy teraz, a obrys narysuj na planie, gdy będzie rzut. Osprzęt w szafie lub racku ma lokalizację obudowy.</p>
      <div style="display:flex;gap:16px;min-height:320px;flex:1;overflow:hidden">
        <div style="width:410px;overflow:auto"><div class="btns" style="justify-content:flex-start;margin:0 0 8px"><button id="r-floor">+ Piętro</button><button id="r-room" class="primary">+ Sala</button></div><div id="r-tree"></div></div>
        <div style="flex:1;display:flex;flex-direction:column;overflow:hidden"><input id="r-filter" placeholder="Szukaj…" style="margin:0 0 6px" value="${esc(filter)}">
          <div id="r-objs" style="flex:1;overflow:auto"></div>
          <div style="display:flex;gap:8px;align-items:center;margin-top:8px"><select id="r-target" style="flex:1"></select><button id="r-move" class="primary">Przenieś zaznaczone do sali</button></div></div>
      </div>
      <div class="btns"><button id="r-close">Zamknij</button></div></div>`;
    document.body.appendChild(o);
    const q = <T extends HTMLElement>(s: string, root: ParentNode = o) => root.querySelector(s) as T;
    o.querySelectorAll('input').forEach((i) => i.addEventListener('keydown', (ev) => ev.stopPropagation()));
    q('#r-close').addEventListener('click', () => o.remove());
    const run = (label: string, m: Parameters<Store['dispatch']>[1]) => { try { store.dispatch(label, m); c.changed(); render(); return true; } catch (err) { c.say(String((err as Error).message)); return false; } };
    q('#r-floor').addEventListener('click', () => {
      const names = new Set(floorsOf(store.state).map(([, f]) => f.name)); let n = names.size, nm = n ? `Piętro ${n}` : 'Parter'; while (names.has(nm)) nm = `Piętro ${++n}`;
      run('Dodaj piętro', floorCmd.add(newId('flr'), nm));
    });
    q('#r-room').addEventListener('click', () => {
      const names = new Set(Object.values<any>(store.state.spaces ?? {}).map((s) => s.name)); let n = names.size + 1, nm = `Sala ${n}`; while (names.has(nm)) nm = `Sala ${++n}`;
      run('Dodaj salę', plan.addRoom(newId('spc'), nm, floorsOf(store.state).at(-1)?.[0]));
    });
    const fi = q<HTMLInputElement>('#r-filter'); fi.addEventListener('input', () => { filter = fi.value; renderObjs(); });
    q('#r-move').addEventListener('click', () => {
      const ids = [...checked], sid = q<HTMLSelectElement>('#r-target').value || null; if (!ids.length) { c.say('Zaznacz obiekty do przeniesienia'); return; }
      const pos = sid ? placeBesideRoom(store.state, c.view(), ids, sid) : {};
      if (run(sid ? 'Przenieś do sali' : 'Usuń przypisanie do sali', moveToRoom(ids, sid, pos))) { checked.clear(); render(); }
    });

    function renderTree() {
      const p = store.state, rooms = Object.entries<any>(p.spaces ?? {}), count = (sid: string) => [...Object.keys(p.equipment), ...Object.keys(p.racks ?? {}), ...Object.keys(p.cabinets ?? {})].filter((id) => locationOf(p, id)?.spaceId === sid).length;
      const fl = floorsOf(p), floorSel = (sid: string, cur?: string) => `<select class="r-sfloor" data-id="${sid}"><option value="">bez piętra</option>${fl.map(([fid, f]) => `<option value="${fid}"${fid === cur ? ' selected' : ''}>${esc(f.name)}</option>`).join('')}</select>`;
      const roomRow = ([sid, s]: [string, any]) => { const n = count(sid); return `<div style="display:flex;gap:8px;align-items:center;padding:3px 0;margin-left:16px"><input class="r-sname" data-id="${sid}" value="${esc(s.name)}" style="flex:1;min-width:0">${floorSel(sid, s.floorId)}<span class="imp" title="Obiekty przypisane do sali" style="white-space:nowrap;min-width:3.2em;text-align:right">${n} ob.</span><span class="imp" title="${hasOutline(p, sid) ? 'Sala ma obrys na planie' : 'Sala bez obrysu: narysuj go na planie, gdy będzie rzut'}" style="width:1.2em;text-align:center;opacity:${hasOutline(p, sid) ? 0 : 1}">⬚</span><button class="r-sdel" data-id="${sid}" title="Usuń salę">✕</button></div>`; };
      const sec = fl.map(([fid, f], i) => `<div class="pc" style="margin:0 0 8px"><div style="display:flex;gap:6px;align-items:center"><b style="min-width:2.2em">${esc(floorTag(p, fid) ?? '')}</b><input class="r-fname" data-id="${fid}" value="${esc(f.name)}" style="flex:1;min-width:0"><input class="r-felev" data-id="${fid}" type="number" step="0.1" value="${f.elevationMm !== undefined ? f.elevationMm / 1000 : ''}" placeholder="poziom [m]" title="Poziom podłogi piętra nad poziomem odniesienia [m]; używany w długościach kabli między piętrami" aria-label="Poziom piętra w metrach" style="width:6.5em"><button class="r-fup" data-id="${fid}" title="Wyżej"${i ? '' : ' disabled style="opacity:.3;cursor:default"'}>▲</button><button class="r-fdown" data-id="${fid}" title="Niżej"${i < fl.length - 1 ? '' : ' disabled style="opacity:.3;cursor:default"'}>▼</button><button class="r-fdel" data-id="${fid}">Usuń piętro</button></div>${rooms.filter(([, s]) => s.floorId === fid).map(roomRow).join('') || '<div class="imp" style="padding:3px 12px">Brak sal</div>'}</div>`).join('');
      const loose = rooms.filter(([, s]) => !s.floorId || !p.floors?.[s.floorId]);
      q('#r-tree').innerHTML = sec + (loose.length || !fl.length ? `<div class="pc"><b>Bez piętra</b>${loose.map(roomRow).join('') || '<div class="imp" style="padding:3px 12px">Brak sal</div>'}</div>` : '');
      const tree = q('#r-tree');
      tree.querySelectorAll('input').forEach((i) => i.addEventListener('keydown', (ev) => ev.stopPropagation()));
      tree.querySelectorAll<HTMLInputElement>('.r-felev').forEach((e) => e.addEventListener('change', () => { const v = e.value.trim().replace(',', '.'); run('Poziom piętra', floorCmd.setElevation(e.dataset.id!, v === '' ? null : Math.round(Number(v) * 1000))); }));
      tree.querySelectorAll<HTMLInputElement>('.r-fname').forEach((e) => e.addEventListener('change', () => run('Nazwa piętra', floorCmd.rename(e.dataset.id!, e.value))));
      tree.querySelectorAll<HTMLInputElement>('.r-sname').forEach((e) => e.addEventListener('change', () => run('Nazwa sali', (d) => { const sp = d.spaces?.[e.dataset.id!]; if (!sp) return; if (!e.value.trim()) throw new CommandError('Podaj nazwę sali'); sp.name = e.value.trim(); })));
      tree.querySelectorAll<HTMLSelectElement>('.r-sfloor').forEach((e) => e.addEventListener('change', () => run('Piętro sali', plan.setSpaceFloor(e.dataset.id!, e.value || null))));
      tree.querySelectorAll<HTMLButtonElement>('.r-fup').forEach((e) => e.addEventListener('click', () => run('Kolejność pięter', floorCmd.move(e.dataset.id!, -1))));
      tree.querySelectorAll<HTMLButtonElement>('.r-fdown').forEach((e) => e.addEventListener('click', () => run('Kolejność pięter', floorCmd.move(e.dataset.id!, 1))));
      tree.querySelectorAll<HTMLButtonElement>('.r-fdel').forEach((e) => e.addEventListener('click', () => { if (e.dataset.armed) run('Usuń piętro', floorCmd.remove(e.dataset.id!)); else { e.dataset.armed = '1'; e.textContent = 'Na pewno? Sale zostaną bez piętra'; } }));
      tree.querySelectorAll<HTMLButtonElement>('.r-sdel').forEach((e) => e.addEventListener('click', () => { if (e.dataset.armed) run('Usuń salę', plan.removeSpace(e.dataset.id!)); else { e.dataset.armed = '1'; e.textContent = 'Na pewno? Usunie przypisania i zawartość sali na planie'; } }));
    }
    function renderObjs() {
      const p = store.state, f = filter.trim().toLowerCase();
      const all: [string, string, string][] = [
        ...Object.entries<any>(p.equipment).map(([id, i]) => [id, i.name, 'urządzenie'] as [string, string, string]),
        ...Object.entries<any>(p.racks ?? {}).map(([id, r]) => [id, r.name, 'rack'] as [string, string, string]),
        ...Object.entries<any>(p.cabinets ?? {}).map(([id, cb]) => [id, cb.name, 'szafa'] as [string, string, string]),
      ].sort((a, b) => a[1].localeCompare(b[1], 'pl', { numeric: true }));
      const rows = all.filter(([, n, k]) => !f || `${n} ${k}`.toLowerCase().includes(f));
      for (const id of [...checked]) if (!all.some(([k]) => k === id) || lockedReason(store, id)) checked.delete(id);
      q('#r-objs').innerHTML = rows.length ? `<table style="width:100%;border-collapse:collapse;table-layout:fixed"><colgroup><col style="width:28px"><col style="width:50%"><col></colgroup><tr class="imp"><th></th><th style="text-align:left">Nazwa</th><th style="text-align:left">Sala</th></tr>${rows.map(([id, n, k]) => { const why = lockedReason(store, id); return `<tr${why ? ` title="${esc(why)}" style="opacity:.55"` : ''}><td><input type="checkbox" class="r-obj" data-id="${id}"${checked.has(id) ? ' checked' : ''}${why ? ' disabled' : ''} aria-label="Zaznacz ${esc(n)}"></td><td style="padding:2px 12px 2px 0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${esc(n)}">${esc(n)} <span class="imp">${k}</span></td><td style="padding:2px 0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${esc(locationLabel(p, id) ?? '')}">${esc(locationLabel(p, id) ?? '—')}</td></tr>`; }).join('')}</table>` : '<div class="imp">Brak obiektów</div>';
      q('#r-objs').querySelectorAll<HTMLInputElement>('.r-obj').forEach((e) => e.addEventListener('change', () => { if (e.checked) checked.add(e.dataset.id!); else checked.delete(e.dataset.id!); }));
    }
    function render() { renderTree(); renderObjs(); const t = q<HTMLSelectElement>('#r-target'), cur = t.value; t.innerHTML = roomOptions(store, cur || undefined); }
    render();
  }
  return { open };
}
