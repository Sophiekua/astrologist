// Stripe webhook: keeps public.pro_members in step with each subscription.
// In Stripe, send these events to https://<your site>/api/stripe-webhook :
//   checkout.session.completed, customer.subscription.created,
//   customer.subscription.updated, customer.subscription.deleted
import crypto from 'node:crypto';

const TOLERANCE_S = 300;

// Read the exact bytes Stripe signed. Do not touch req.body first: on Vercel that parses and consumes the stream.
async function rawBody(req) {
  const chunks = [];
  for await (const c of req) chunks.push(typeof c === 'string' ? Buffer.from(c) : c);
  return Buffer.concat(chunks).toString('utf8');
}

export function verifySignature(payload, header, secret, now = Math.floor(Date.now() / 1000)) {
  if (!header || !secret) return false;
  let t = null; const v1 = [];
  for (const kv of String(header).split(',')) {
    const [k, v] = kv.split('=');
    if (k === 't') t = Number(v); else if (k === 'v1' && v) v1.push(v);
  }
  if (!t || !v1.length || Math.abs(now - t) > TOLERANCE_S) return false;
  const want = crypto.createHmac('sha256', secret).update(`${t}.${payload}`, 'utf8').digest('hex');
  return v1.some((sig) => sig.length === want.length && crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(want)));
}

async function upsert(row) {
  const r = await fetch(`${process.env.SUPABASE_URL}/rest/v1/pro_members?on_conflict=user_id`, {
    method: 'POST',
    headers: {
      apikey: process.env.SUPABASE_SERVICE_ROLE_KEY,
      authorization: `Bearer ${process.env.SUPABASE_SERVICE_ROLE_KEY}`,
      'content-type': 'application/json',
      prefer: 'resolution=merge-duplicates,return=minimal',
    },
    body: JSON.stringify({ ...row, updated_at: new Date().toISOString() }),
  });
  if (!r.ok) throw new Error('database ' + r.status);
}

const toIso = (s) => (s ? new Date(s * 1000).toISOString() : null);
// Newer Stripe API versions keep the period end on the subscription item.
const periodEnd = (sub) => sub.current_period_end || (sub.items && sub.items.data && sub.items.data[0] && sub.items.data[0].current_period_end) || null;

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).end();
  if (!process.env.STRIPE_WEBHOOK_SECRET || !process.env.SUPABASE_SERVICE_ROLE_KEY || !process.env.SUPABASE_URL) return res.status(503).json({ message: 'Webhook not configured.' });
  const payload = await rawBody(req);
  if (!verifySignature(payload, req.headers['stripe-signature'], process.env.STRIPE_WEBHOOK_SECRET)) return res.status(400).json({ message: 'Bad signature.' });
  let ev;
  try { ev = JSON.parse(payload); } catch { return res.status(400).json({ message: 'Bad payload.' }); }
  const o = ev.data && ev.data.object;
  try {
    if (ev.type === 'checkout.session.completed' && o && o.mode === 'subscription') {
      const uid = o.client_reference_id || (o.metadata && o.metadata.user_id);
      if (uid) await upsert({ user_id: uid, stripe_customer: o.customer, stripe_subscription: o.subscription, status: 'active' });
    } else if (/^customer\.subscription\.(created|updated|deleted)$/.test(ev.type) && o) {
      const uid = o.metadata && o.metadata.user_id;
      if (uid) await upsert({ user_id: uid, stripe_customer: o.customer, stripe_subscription: o.id, status: ev.type.endsWith('deleted') ? 'canceled' : o.status, current_period_end: toIso(periodEnd(o)) });
    }
  } catch (e) {
    return res.status(500).json({ message: 'Could not record the subscription.' }); // Stripe retries
  }
  return res.status(200).json({ received: true });
}
