// Pro plan: £1.50 a month through Stripe Checkout.
// POST { action: 'status' }   -> { pro, billing }  (billing: whether Stripe is set up on this site)
// POST { action: 'checkout' } -> { url }  Stripe Checkout page for the subscription
// POST { action: 'portal' }   -> { url }  Stripe customer portal to update the card or cancel
import { signedInUser, isPro, proRow, stripe } from './_pro.js';

const PRICE_PENCE = 150; // £1.50, used when STRIPE_PRICE_ID is not set

function origin(req) {
  if (process.env.SITE_URL) return process.env.SITE_URL.replace(/\/$/, '');
  const host = req.headers['x-forwarded-host'] || req.headers.host;
  return `https://${host}`;
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(405).json({ message: 'Use POST.' });
  const user = await signedInUser(req).catch(() => null);
  if (!user) return res.status(401).json({ code: 'not_signed_in', message: 'Please sign in first.' });
  const billing = Boolean(process.env.STRIPE_SECRET_KEY);
  const action = (req.body && req.body.action) || 'status';

  try {
    if (action === 'status') return res.status(200).json({ pro: await isPro(user), billing });
    if (!billing) return res.status(503).json({ code: 'billing_off', message: 'Payments are not set up on this site yet.' });

    if (action === 'checkout') {
      if (await isPro(user)) return res.status(409).json({ code: 'already_pro', message: 'You are already on Pro.' });
      const row = await proRow(user).catch(() => null);
      const item = process.env.STRIPE_PRICE_ID
        ? { price: process.env.STRIPE_PRICE_ID, quantity: 1 }
        : { quantity: 1, price_data: { currency: 'gbp', unit_amount: PRICE_PENCE, recurring: { interval: 'month' }, product_data: { name: 'Astrologist Pro' } } };
      const s = await stripe('checkout/sessions', {
        mode: 'subscription',
        'line_items[0]': item,
        client_reference_id: user.id,
        ...(row && row.stripe_customer ? { customer: row.stripe_customer } : { customer_email: user.email }),
        'subscription_data[metadata][user_id]': user.id,
        'metadata[user_id]': user.id,
        allow_promotion_codes: 'true',
        success_url: `${origin(req)}/#pro=welcome`,
        cancel_url: `${origin(req)}/#pro=cancelled`,
      });
      return res.status(200).json({ url: s.url });
    }

    if (action === 'portal') {
      const row = await proRow(user).catch(() => null);
      if (!row || !row.stripe_customer) return res.status(404).json({ code: 'no_customer', message: 'There is no subscription on this account yet.' });
      const s = await stripe('billing_portal/sessions', { customer: row.stripe_customer, return_url: `${origin(req)}/#home` });
      return res.status(200).json({ url: s.url });
    }
    return res.status(400).json({ message: 'Unknown action.' });
  } catch (e) {
    return res.status(502).json({ code: 'billing_error', message: 'Sorry, the payment service could not be reached. Please try again.' });
  }
}
