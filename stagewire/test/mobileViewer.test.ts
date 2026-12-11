import { describe, it, expect } from 'vitest';
import { mobileData, mobileViewerHtml, diagramSvg, viewOf, MOBILE_FORMAT } from '../src/mobileViewer.ts';
import { assemblyCmd } from '../src/assembly.ts';
import { Store } from '../src/store.ts';
import { fixture, clone } from './helpers.ts';

describe('Podgląd mobilny', () => {
  it('dane: kable z końcami i treścią QR, urządzenia z kablami; bez definicji i ścieżek', () => {
    const p = fixture('conference-mini.json'), d = mobileData(p, { now: '2026-12-10 10:00' });
    expect(d.format).toBe(MOBILE_FORMAT); expect(d.projectId).toBe(p.id);
    const v1 = d.cables.find((c) => c.number === 'V001')!;
    expect(v1).toMatchObject({ from: 'CAM1 · SDI OUT', to: 'MIX1 · SDI IN 1', lengthM: 15, qr: `stagewire:${p.id}/cbl_1` });
    expect(d.devices.find((x) => x.name === 'MIX1')!.cables.length).toBe(4);
    const json = JSON.stringify(d); expect(json).not.toContain('definitions'); expect(json).not.toMatch(/[A-Z]:\\\\|\/home\//);
  });

  it('status montażu i ekipa trafiają do kart; plik projektu nie jest zmieniany', () => {
    const s = new Store(fixture('conference-mini.json'));
    s.dispatch('st', assemblyCmd.setStatus([{ kind: 'cable', id: 'cbl_1' }], 'laid')); s.dispatch('ek', assemblyCmd.setCrew([{ kind: 'cable', id: 'cbl_1' }], 'Wizja'));
    const before = JSON.stringify(s.state);
    const html = mobileViewerHtml(s.state);
    expect(JSON.stringify(s.state)).toBe(before);
    expect(html).toContain('"status":"ułożony"'); expect(html).toContain('"crew":"Wizja"');
  });

  it('HTML jest samodzielny i odporny na wstrzyknięcie przez nazwy', () => {
    const p = clone(fixture('conference-mini.json')); p.equipment.eqi_cam1.name = 'CAM</script><script>alert(1)</script>';
    const html = mobileViewerHtml(p, { jsqr: 'window.jsQR=function(){}; // </script> w komentarzu' });
    expect(html.match(/<\/script>/g)!.length).toBe(3); // dane, jsQR, kod podglądu
    expect(html).not.toMatch(/<script[^>]+src=|<link[^>]+href=/); expect(html.replace(/http:\/\/www\.w3\.org\/2000\/svg/g, '')).not.toMatch(/https?:\/\//);
    expect(html).toContain('\\u003c/script>');
  });

  it('schemat jako SVG z blokami wszystkich urządzeń', () => {
    const p = fixture('conference-mini.json'), svg = diagramSvg(p, viewOf(p));
    expect(svg.startsWith('<svg')).toBe(true);
    for (const id of Object.keys(p.equipment)) expect(svg).toContain(`data-id="${id}"`);
  });
});
