// Checks that Geoapify features are turned into the Overpass-style elements the app expects.
import test from 'node:test';
import assert from 'node:assert/strict';
import { toElements } from '../api/places.js';

const feat = (properties) => ({ type: 'Feature', properties });

test('keeps the original OpenStreetMap tags and id', () => {
  const [e] = toElements([feat({ name: 'Dishoom', lat: 51.51, lon: -0.12, categories: ['catering', 'catering.restaurant', 'catering.restaurant.indian'],
    datasource: { sourcename: 'openstreetmap', raw: { name: 'Dishoom', amenity: 'restaurant', cuisine: 'indian', outdoor_seating: 'yes', osm_id: 123, osm_type: 'n' } } })]);
  assert.deepEqual(e, { type: 'node', id: 123, lat: 51.51, lon: -0.12, tags: { name: 'Dishoom', amenity: 'restaurant', cuisine: 'indian', outdoor_seating: 'yes' } });
});

test('fills amenity, cuisine and website from Geoapify fields when raw tags are missing', () => {
  const [e] = toElements([feat({ name: 'Bao Bar', lat: 1, lon: 2, website: 'https://bao.example', place_id: 'abc', categories: ['catering.fast_food', 'catering.fast_food.taiwanese'] })]);
  assert.equal(e.type, 'geo');
  assert.equal(e.id, 'abc');
  assert.equal(e.tags.amenity, 'fast_food');
  assert.equal(e.tags.cuisine, 'taiwanese');
  assert.equal(e.tags.website, 'https://bao.example');
});

test('maps bakeries, taprooms and relation ids', () => {
  const out = toElements([
    feat({ name: 'Ole & Steen', lat: 1, lon: 2, categories: ['commercial.food_and_drink.bakery'], place_id: 'b1' }),
    feat({ name: 'Tap House', lat: 1, lon: 2, categories: ['catering.taproom'], datasource: { raw: { osm_id: -55, osm_type: 'r' } } }),
  ]);
  assert.equal(out[0].tags.shop, 'bakery');
  assert.equal(out[1].tags.amenity, 'bar');
  assert.equal(out[1].type, 'relation');
  assert.equal(out[1].id, 55);
});

test('skips unnamed places and unrelated categories', () => {
  assert.equal(toElements([feat({ lat: 1, lon: 2, categories: ['catering.cafe'], place_id: 'x' })]).length, 0);
  assert.equal(toElements([feat({ name: 'Bank', lat: 1, lon: 2, categories: ['service.financial'], place_id: 'y' })]).length, 0);
  assert.equal(toElements(null).length, 0);
});

test('keeps places to visit and sport venues, rebuilding tags from categories when needed', () => {
  const out = toElements([
    feat({ name: 'Tate Modern', lat: 1, lon: 2, categories: ['entertainment.museum'], datasource: { raw: { name: 'Tate Modern', tourism: 'museum', wikidata: 'Q193375', osm_id: 7, osm_type: 'w' } } }),
    feat({ name: 'Kew Gardens', lat: 1, lon: 2, categories: ['leisure.park.garden'], place_id: 'k' }),
    feat({ name: 'Private Pool', lat: 1, lon: 2, categories: ['sport.swimming_pool'], datasource: { raw: { leisure: 'swimming_pool', access: 'private', osm_id: 9, osm_type: 'n' } } }),
  ]);
  assert.equal(out[0].tags.tourism, 'museum');
  assert.equal(out[0].tags.wikidata, 'Q193375');
  assert.equal(out[1].tags.leisure, 'garden');
  assert.equal(out[2].tags.access, 'private');
});

test('main search asks for culture, outdoors and sport separately so none crowds out the others', async () => {
  const { default: handler } = await import('../api/places.js');
  Object.assign(process.env, { GEOAPIFY_KEY: 'k', SUPABASE_URL: 'https://sb.test', SUPABASE_ANON_KEY: 'a' });
  const calls = [], real = globalThis.fetch;
  const feat = (id, cat, raw) => ({ properties: { name: 'P' + id, lat: 51.5, lon: -0.1, categories: [cat], datasource: { raw: { osm_type: 'n', osm_id: id, ...raw } } } });
  globalThis.fetch = async (u) => {
    u = String(u);
    if (u.includes('/auth/v1/user')) return { ok: true, json: async () => ({ id: 'u1' }) };
    calls.push(u);
    if (u.includes('categories=sport')) return { ok: false, status: 500 };
    if (u.includes('entertainment.museum')) return { ok: true, status: 200, json: async () => ({ features: [feat(1, 'entertainment.museum', { tourism: 'museum' }), feat(2, 'leisure.park', { leisure: 'park' })] }) };
    return { ok: true, status: 200, json: async () => ({ features: [feat(2, 'leisure.park', { leisure: 'park' })] }) };
  };
  let code, body;
  const res = { setHeader() {}, status(c) { code = c; return this; }, json(b) { body = b; return this; } };
  try { await handler({ method: 'GET', headers: { authorization: 'Bearer t' }, query: { kind: 'main', lat: '51.5', lon: '-0.1', r: '6000' } }, res); }
  finally { globalThis.fetch = real; }
  assert.equal(code, 200);
  assert.equal(calls.length, 4);
  assert.ok(calls.some((u) => u.includes('entertainment.zoo') && u.includes(',25000') && u.includes('limit=20')));
  assert.ok(calls.some((u) => u.includes('limit=150') && u.includes('entertainment.museum')));
  assert.deepEqual(body.elements.map((e) => e.tags.name).sort(), ['P1', 'P2']);
});
