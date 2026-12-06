// Food and drink places near a point, from Geoapify's Places API (OpenStreetMap data).
// The browser calls this function so the secret GEOAPIFY_KEY never leaves the server.
// Only signed-in users can call it, so strangers can't use up the free daily allowance.
// Docs: https://apidocs.geoapify.com/docs/places/

const CATEGORIES = 'catering,commercial.food_and_drink.bakery';
const KEEP = ['name', 'amenity', 'shop', 'cuisine', 'diet:vegan', 'diet:vegetarian', 'website', 'contact:website', 'wikipedia', 'wikidata',
  'addr:suburb', 'addr:district', 'addr:city', 'opening_hours', 'outdoor_seating', 'takeaway', 'wheelchair', 'reservation', 'food',
  'cocktails', 'drink:wine', 'brand', 'fee'];
const AMENITY = { restaurant: 'restaurant', cafe: 'cafe', bar: 'bar', taproom: 'bar', pub: 'pub', biergarten: 'biergarten',
  fast_food: 'fast_food', food_court: 'food_court', ice_cream: 'ice_cream' };
const OSM_TYPE = { n: 'node', w: 'way', r: 'relation', node: 'node', way: 'way', relation: 'relation' };

// Turns Geoapify GeoJSON features into the same shape the app uses for Overpass results.
export function toElements(features) {
  const out = [];
  for (const f of Array.isArray(features) ? features : []) {
    const p = (f && f.properties) || {};
    const raw = (p.datasource && p.datasource.raw) || {};
    const tags = {};
    for (const k of KEEP) if (raw[k] != null && raw[k] !== '') tags[k] = String(raw[k]).slice(0, 200);
    if (!tags.name && p.name) tags.name = String(p.name).slice(0, 200);
    if (!tags.name) continue;
    const cats = Array.isArray(p.categories) ? p.categories : [];
    if (!tags.amenity && !tags.shop) {
      const c = cats.find((x) => /^catering\.[a-z_]+/.test(x));
      const a = c && AMENITY[c.split('.')[1]];
      if (a) tags.amenity = a;
      else if (cats.some((x) => x.startsWith('commercial.food_and_drink.bakery'))) tags.shop = 'bakery';
      else continue;
    }
    if (!tags.cuisine) {
      const c = cats.find((x) => /^catering\.(restaurant|fast_food|cafe)\.[a-z_]+$/.test(x));
      if (c) tags.cuisine = c.split('.')[2];
    }
    if (!tags.website && p.website) tags.website = String(p.website).slice(0, 200);
    if (!tags.opening_hours && p.opening_hours) tags.opening_hours = String(p.opening_hours).slice(0, 200);
    if (!tags['addr:suburb'] && p.suburb) tags['addr:suburb'] = String(p.suburb).slice(0, 40);
    const type = OSM_TYPE[raw.osm_type];
    const id = type && Number.isFinite(+raw.osm_id) ? Math.abs(+raw.osm_id) : String(p.place_id || '').slice(0, 80);
    if (!id) continue;
    out.push({ type: type || 'geo', id, lat: +p.lat, lon: +p.lon, tags });
  }
  return out;
}

async function signedInUser(req) {
  const token = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  if (!token || !process.env.SUPABASE_URL || !process.env.SUPABASE_ANON_KEY) return null;
  const r = await fetch(`${process.env.SUPABASE_URL}/auth/v1/user`, {
    headers: { apikey: process.env.SUPABASE_ANON_KEY, authorization: `Bearer ${token}` },
  });
  return r.ok ? r.json() : null;
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'GET') return res.status(405).json({ message: 'Use GET.' });
  const key = process.env.GEOAPIFY_KEY;
  if (!key) return res.status(503).json({ code: 'not_set_up', message: 'Place search is not set up on this site.' });
  const who = await signedInUser(req).catch(() => null);
  if (!who) return res.status(401).json({ code: 'not_granted', message: 'Please sign in to search for places.' });

  const lat = +req.query.lat, lon = +req.query.lon, r = Math.round(+req.query.r || 900);
  if (!(Math.abs(lat) <= 90 && Math.abs(lon) <= 180) || !(r >= 200 && r <= 3000)) return res.status(400).json({ message: 'Bad location.' });
  const la = lat.toFixed(4), lo = lon.toFixed(4);
  const url = `https://api.geoapify.com/v2/places?categories=${CATEGORIES}&conditions=named&filter=circle:${lo},${la},${r}` +
    `&bias=proximity:${lo},${la}&limit=300&lang=en&apiKey=${encodeURIComponent(key)}`;
  const ac = new AbortController(), tm = setTimeout(() => ac.abort(), 15000);
  try {
    const up = await fetch(url, { signal: ac.signal });
    if (!up.ok) return res.status(up.status === 429 ? 429 : 502).json({ code: up.status === 429 ? 'rate_limited' : 'upstream', message: 'The place service is busy right now.' });
    const j = await up.json();
    res.setHeader('Cache-Control', 'private, max-age=3600');
    return res.status(200).json({ elements: toElements(j.features) });
  } catch {
    return res.status(504).json({ code: 'upstream', message: 'The place service did not respond in time.' });
  } finally {
    clearTimeout(tm);
  }
}
