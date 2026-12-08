// Shared helpers for the Pro plan. Files starting with "_" in /api are not deployed as endpoints.
// Pro status lives in the Supabase table public.pro_members (see supabase/pro.sql). Only the Stripe
// webhook writes it, with the service-role key; signed-in users can read their own row.

export async function signedInUser(req) {
  const token = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  if (!token || !process.env.SUPABASE_URL || !process.env.SUPABASE_ANON_KEY) return null;
  const r = await fetch(`${process.env.SUPABASE_URL}/auth/v1/user`, {
    headers: { apikey: process.env.SUPABASE_ANON_KEY, authorization: `Bearer ${token}` },
  });
  if (!r.ok) return null;
  const u = await r.json();
  return u && u.id ? { ...u, token } : null;
}

// Emails listed in PRO_EMAILS (comma-separated) get Pro without paying: for the site owner and testers.
const freeEmails = () => (process.env.PRO_EMAILS || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
const ACTIVE = new Set(['active', 'trialing']);

export async function proRow(user) {
  const r = await fetch(`${process.env.SUPABASE_URL}/rest/v1/pro_members?user_id=eq.${encodeURIComponent(user.id)}&select=status,current_period_end,stripe_customer`, {
    headers: { apikey: process.env.SUPABASE_ANON_KEY, authorization: `Bearer ${user.token}` },
  });
  if (!r.ok) return null;
  const rows = await r.json();
  return Array.isArray(rows) && rows[0] ? rows[0] : null;
}

export function rowIsPro(row) {
  if (!row || !ACTIVE.has(row.status)) return false;
  return !row.current_period_end || new Date(row.current_period_end).getTime() > Date.now() - 864e5; // a day's grace for renewals
}

export async function isPro(user) {
  if (!user) return false;
  if (user.email && freeEmails().includes(String(user.email).toLowerCase())) return true;
  return rowIsPro(await proRow(user).catch(() => null));
}

// Minimal Stripe REST client: form-encoded requests with the secret key, kept on the server.
export async function stripe(path, params = {}, method = 'POST') {
  const body = new URLSearchParams();
  const add = (k, v) => {
    if (v === undefined || v === null) return;
    if (typeof v === 'object') for (const [k2, v2] of Object.entries(v)) add(`${k}[${k2}]`, v2);
    else body.append(k, String(v));
  };
  for (const [k, v] of Object.entries(params)) add(k, v);
  const url = `https://api.stripe.com/v1/${path}${method === 'GET' && body.toString() ? '?' + body : ''}`;
  const r = await fetch(url, {
    method,
    headers: { authorization: `Bearer ${process.env.STRIPE_SECRET_KEY}`, 'content-type': 'application/x-www-form-urlencoded' },
    body: method === 'GET' ? undefined : body,
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) { const e = new Error((j.error && j.error.message) || `Stripe error ${r.status}`); e.status = r.status; throw e; }
  return j;
}
