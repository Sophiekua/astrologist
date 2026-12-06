// In-depth readings: the browser sends the prompt here, and this function calls the
// Claude API with the secret ANTHROPIC_API_KEY, streaming the text back as it is written.
// Only signed-in users can call it, so strangers can't spend your API credit.
import Anthropic from '@anthropic-ai/sdk';

// The key can be saved in Vercel as ANTHROPIC_API_KEY or CLAUDE_KEY.
const API_KEY = process.env.ANTHROPIC_API_KEY || process.env.CLAUDE_KEY;
const client = new Anthropic({ apiKey: API_KEY });
// In-depth reports and chart-photo reading use Claude Opus 5.5 for depth and accuracy.
// Everything lighter (horoscopes, report summaries, group ideas) uses Claude Sonnet 5.5, at half the price per token.
const MODEL = process.env.ANTHROPIC_MODEL || 'claude-opus-5-5';
const LIGHT_MODEL = process.env.ANTHROPIC_MODEL_LIGHT || 'claude-sonnet-5-5';
const EFFORT = { quick: 'low', default: 'medium', complex: 'high' };
const MAX_PROMPT_CHARS = 400_000;
const MAX_IMAGES = 8;
const IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp']);

async function signedInUser(req) {
  const token = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  if (!token || !process.env.SUPABASE_URL || !process.env.SUPABASE_ANON_KEY) return null;
  const r = await fetch(`${process.env.SUPABASE_URL}/auth/v1/user`, {
    headers: { apikey: process.env.SUPABASE_ANON_KEY, authorization: `Bearer ${token}` },
  });
  return r.ok ? r.json() : null;
}

const CACHE_SPLIT = '\n\n<TASK>\n';
function splitForCache(prompt) {
  const i = prompt.lastIndexOf(CACHE_SPLIT);
  if (i < 2000) return [{ type: 'text', text: prompt }];
  return [
    { type: 'text', text: prompt.slice(0, i), cache_control: { type: 'ephemeral' } },
    { type: 'text', text: prompt.slice(i + 2) },
  ];
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ message: 'Use POST.' });
  if (!API_KEY) return res.status(503).json({ code: 'not_granted', message: 'In-depth readings are not set up on this site.' });
  const who = await signedInUser(req).catch(() => null);
  if (!who) return res.status(401).json({ code: 'not_granted', message: 'Please sign in to use in-depth readings.' });

  const body = req.body || {};
  const images = Array.isArray(body.images) ? body.images.slice(0, MAX_IMAGES) : [];
  for (const im of images) {
    if (!im || !IMAGE_TYPES.has(im.type) || typeof im.data !== 'string') return res.status(400).json({ message: 'Unsupported image.' });
  }
  let messages;
  if (typeof body.prompt === 'string' && body.prompt.trim()) {
    if (body.prompt.length > MAX_PROMPT_CHARS) return res.status(413).json({ message: 'That request is too long.' });
    messages = [{
      role: 'user',
      content: [
        ...images.map((im) => ({ type: 'image', source: { type: 'base64', media_type: im.type, data: im.data } })),
        // The role, rules and chart data come first and are the same for every reading of one chart,
        // so they are cached: later readings within 5 minutes pay a tenth of the input price for them.
        ...splitForCache(body.prompt),
      ],
    }];
  } else if (Array.isArray(body.messages) && body.messages.length) {
    messages = body.messages
      .filter((m) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
      .map((m) => ({ role: m.role, content: m.content }));
    if (!messages.length || messages[messages.length - 1].role !== 'user') return res.status(400).json({ message: 'Bad conversation.' });
    if (JSON.stringify(messages).length > MAX_PROMPT_CHARS) return res.status(413).json({ message: 'That request is too long.' });
  } else {
    return res.status(400).json({ message: 'Nothing to read.' });
  }

  res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' });
  const ac = new AbortController();
  req.on('close', () => ac.abort());
  try {
    const stream = client.beta.messages.stream(
      {
        model: body.tier === 'complex' ? MODEL : LIGHT_MODEL,
        max_tokens: 32000,
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default', // if a request is declined by a safety check, the API retries on a suitable fallback model
        output_config: { effort: EFFORT[body.tier] || 'medium' },
        messages,
      },
      { signal: ac.signal },
    );
    for await (const ev of stream) {
      if (ev.type === 'content_block_delta' && ev.delta.type === 'text_delta') res.write(ev.delta.text);
    }
    const final = await stream.finalMessage();
    const meta = { stop: final.stop_reason };
    if (final.stop_reason === 'refusal') meta.error = 'Sorry, this request could not be completed.';
    res.end('\u0000' + JSON.stringify(meta));
  } catch (err) {
    if (ac.signal.aborted) return res.end();
    const status = err && err.status;
    const code = status === 429 ? 'rate_limited' : 'error';
    const message = status === 429 ? 'The reading service is busy. Please try again in a minute.' : 'Sorry, the reading could not be completed.';
    console.error('reading failed', status, err && err.message);
    res.end('\u0000' + JSON.stringify({ error: message, code }));
  }
}
