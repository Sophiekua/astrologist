// Checks the app's own chart maths (index.html + Astronomy Engine) against independent
// reference charts made with the Swiss Ephemeris (tests/reference-charts.json).
// Run: node --test tests/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const root = new URL('..', import.meta.url);
const read = (p) => fs.readFileSync(new URL(p, root), 'utf8');

// Load the chart maths straight from index.html, so the test always checks the code that ships.
function loadApp() {
  const html = read('index.html');
  const start = html.indexOf('const nrm=');
  const numStart = html.indexOf('function numerology(');
  const end = html.indexOf('\n}\n', numStart) + 3;
  assert.ok(start > 0 && numStart > start && end > numStart, 'chart maths not found in index.html');
  const ctx = { console, Date, Math };
  ctx.window = ctx; ctx.self = ctx; ctx.globalThis = ctx;
  vm.createContext(ctx);
  vm.runInContext(read('lib/astronomy.browser.min.js'), ctx);
  if (!ctx.Astronomy) throw new Error('Astronomy Engine did not load');
  vm.runInContext(html.slice(start, end) + '\n;globalThis.__api={calcChart,vedic,chinese,numerology,birthUTC,ayan,nrm};', ctx);
  return ctx.__api;
}

const api = loadApp();
const ref = JSON.parse(read('tests/reference-charts.json'));
const diff = (a, b) => { const d = Math.abs(((a - b) % 360 + 540) % 360 - 180); return d; };
const arcmin = (deg) => (deg * 60).toFixed(2) + '′';
const TOL = { planet: 1 / 60, node: 1 / 60, angle: 1 / 60, cusp: 2 / 60, ayanamsa: 1 / 60 };

for (const r of ref.charts) {
  const c = { ...r.input, name: r.name };
  test(r.name, async (t) => {
    const ch = api.calcChart(c);
    await t.test('planets (tropical)', () => {
      for (const [k, v] of Object.entries(r.P)) {
        const d = diff(ch.P[k].lon, v.lon);
        assert.ok(d <= (k === 'North Node' ? TOL.node : TOL.planet), `${k}: app ${ch.P[k].lon.toFixed(4)}°, reference ${v.lon}°, off by ${arcmin(d)}`);
        if (k !== 'North Node') assert.equal(ch.P[k].retro, v.retro, `${k} retrograde flag`);
      }
    });
    await t.test('Ascendant, Midheaven and Placidus cusps', () => {
      assert.ok(diff(ch.P.Ascendant.lon, r.asc) <= TOL.angle, `Ascendant off by ${arcmin(diff(ch.P.Ascendant.lon, r.asc))}`);
      assert.ok(diff(ch.P.Midheaven.lon, r.mc) <= TOL.angle, `Midheaven off by ${arcmin(diff(ch.P.Midheaven.lon, r.mc))}`);
      assert.equal(ch.houseSystem, 'Placidus');
      r.cusps.forEach((v, i) => assert.ok(diff(ch.cusps[i], v) <= TOL.cusp, `House ${i + 1} cusp off by ${arcmin(diff(ch.cusps[i], v))}`));
    });
    await t.test('Vedic (Lahiri) ayanamsa and Moon sign', () => {
      const d = api.birthUTC(c), ay = api.ayan(d);
      assert.ok(Math.abs(ay - r.ayanamsa) <= TOL.ayanamsa, `ayanamsa app ${ay.toFixed(4)}°, reference ${r.ayanamsa}°`);
      const v = api.vedic(c, ch.P);
      const refMoon = api.nrm(r.P.Moon.lon - r.ayanamsa);
      if (Math.abs((refMoon % (360 / 27)) - 0) > 0.05 && Math.abs((refMoon % (360 / 27)) - 360 / 27) > 0.05) {
        const NAK = Math.floor(refMoon / (360 / 27));
        assert.equal(Math.floor(v.S.Moon.lon / (360 / 27)), NAK, 'Moon nakshatra');
      }
    });
    await t.test('Life Path number', () => assert.equal(api.numerology(c).lifePath, r.lifePath));
    if (r.chineseAnimal) await t.test('Chinese zodiac animal', () => {
      const z = api.chinese(c, ch.P);
      assert.equal(z.animal, r.chineseAnimal, `Lunar New Year per reference: ${r.lunarNewYear}`);
    });
  });
}
