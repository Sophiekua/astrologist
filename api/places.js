// Places near a point for group plans, from Geoapify's Places API (OpenStreetMap data):
// kind=food for cafés, restaurants, pubs and bars; kind=main for places to visit and sport venues.
// The browser calls this function so the secret GEOAPIFY_KEY never leaves the server.
// Only signed-in users can call it, so strangers can't use up the free daily allowance.
// Docs: https://apidocs.geoapify.com/docs/places/

// Each group is its own request with its own limit, so busy categories (sports pitches, parks) can't crowd out museums and theatres.
// The first list in each group is tried first; if Geoapify rejects it, the second is used.
const GROUPS = {
  food: [[['catering,commercial.food_and_drink.bakery'], 300]],
  main: [
    [['entertainment.museum,entertainment.culture,entertainment.cinema', 'entertainment'], 150],
    // Zoos and aquariums are few and often out of town, so they get their own small search over a wider area.
    [['entertainment.zoo,entertainment.aquarium'], 20, 25000],
    [['leisure.park,natural.protected_area,national_park,tourism.attraction.viewpoint,tourism.sights.castle,tourism.sights.ruines,commercial.marketplace',
      'leisure.park,natural.protected_area,national_park,commercial.marketplace'], 100],
    [['sport,activity.sport_club,entertainment.bowling_alley,entertainment.miniature_golf,entertainment.water_park', 'sport'], 150],
  ],
};
const RADIUS = { food: [200, 3000], main: [500, 8000] };
const KEEP = ['name', 'amenity', 'shop', 'tourism', 'leisure', 'historic', 'sport', 'access', 'cuisine', 'diet:vegan', 'diet:vegetarian', 'website', 'contact:website', 'wikipedia', 'wikidata',
  'addr:suburb', 'addr:district', 'addr:city', 'opening_hours', 'outdoor_seating', 'takeaway', 'wheelchair', 'reservation', 'food',
  'cocktails', 'drink:wine', 'brand', 'fee'];
const AMENITY = { restaurant: 'restaurant', cafe: 'cafe', bar: 'bar', taproom: 'bar', pub: 'pub', biergarten: 'biergarten',
  fast_food: 'fast_food', food_court: 'food_court', ice_cream: 'ice_cream' };
// When Geoapify has no raw OpenStreetMap tags, rebuild the main tag from its category
const FROM_CAT = [['entertainment.museum', 'tourism', 'museum'], ['entertainment.culture.gallery', 'tourism', 'gallery'], ['entertainment.culture.arts_centre', 'amenity', 'arts_centre'],
  ['entertainment.culture.theatre', 'amenity', 'theatre'], ['entertainment.cinema', 'amenity', 'cinema'], ['entertainment.zoo', 'tourism', 'zoo'], ['entertainment.aquarium', 'tourism', 'aquarium'],
  ['entertainment.bowling_alley', 'leisure', 'bowling_alley'], ['entertainment.miniature_golf', 'leisure', 'miniature_golf'], ['entertainment.water_park', 'leisure', 'water_park'],
  ['tourism.attraction.viewpoint', 'tourism', 'viewpoint'], ['tourism.sights.castle', 'historic', 'castle'], ['leisure.park.garden', 'leisure', 'garden'],
  ['leisure.park.nature_reserve', 'leisure', 'nature_reserve'], ['leisure.park', 'leisure', 'park'], ['commercial.marketplace', 'amenity', 'marketplace'],
  ['sport.swimming_pool', 'leisure', 'swimming_pool'], ['sport.ice_rink', 'leisure', 'ice_rink'], ['sport.sports_centre', 'leisure', 'sports_centre']];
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
    if (!tags.amenity && !tags.shop && !tags.tourism && !tags.leisure && !tags.historic && !tags.sport) {
      const c = cats.find((x) => /^catering\.[a-z_]+/.test(x));
      const a = c && AMENITY[c.split('.')[1]];
      const f = FROM_CAT.find(([k]) => cats.some((x) => x === k || x.startsWith(k + '.')));
      if (a) tags.amenity = a;
      else if (cats.some((x) => x.startsWith('commercial.food_and_drink.bakery'))) tags.shop = 'bakery';
      else if (f) tags[f[1]] = f[2];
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

  const kind = req.query.kind === 'main' ? 'main' : 'food';
  const lat = +req.query.lat, lon = +req.query.lon, r = Math.round(+req.query.r || 900), [rMin, rMax] = RADIUS[kind];
  if (!(Math.abs(lat) <= 90 && Math.abs(lon) <= 180) || !(r >= rMin && r <= rMax)) return res.status(400).json({ message: 'Bad location.' });
  const la = lat.toFixed(4), lo = lon.toFixed(4);
  const url = (cats, limit, rad) => `https://api.geoapify.com/v2/places?categories=${cats}&conditions=named&filter=circle:${lo},${la},${rad}` +
    `&bias=proximity:${lo},${la}&limit=${limit}&lang=en&apiKey=${encodeURIComponent(key)}`;
  const ac = new AbortController(), tm = setTimeout(() => ac.abort(), 15000);
  const one = async ([lists, limit, wide]) => {
    const rad = wide ? Math.max(r, wide) : r;
    let up;
    for (const cats of lists) { up = await fetch(url(cats, limit, rad), { signal: ac.signal }); if (up.status !== 400) break; }
    if (!up.ok) { const e = new Error('upstream'); e.status = up.status; throw e; }
    return (await up.json()).features || [];
  };
  try {
    const got = await Promise.allSettled(GROUPS[kind].map(one));
    const ok = got.filter((x) => x.status === 'fulfilled');
    if (!ok.length) {
      const busy = got.some((x) => x.reason && x.reason.status === 429);
      if (got.every((x) => x.reason && x.reason.name === 'AbortError')) throw new Error('timeout');
      return res.status(busy ? 429 : 502).json({ code: busy ? 'rate_limited' : 'upstream', message: 'The place service is busy right now.' });
    }
    const seen = new Set(), elements = [];
    for (const el of toElements(ok.flatMap((x) => x.value))) { const k = el.type + el.id; if (!seen.has(k)) { seen.add(k); elements.push(el); } }
    res.setHeader('Cache-Control', 'private, max-age=3600');
    return res.status(200).json({ elements });
  } catch {
    return res.status(504).json({ code: 'upstream', message: 'The place service did not respond in time.' });
  } finally {
    clearTimeout(tm);
  }
}
