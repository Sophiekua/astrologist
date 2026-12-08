/* Astrologist hosting layer for Vercel + Supabase.
 *
 * The app (index.html) was first built as a Claude artifact, where the page reaches
 * storage, sign-in, Claude and downloads through `window.claude.use(name)`.
 * This file provides the same interface on a normal website:
 *   db, user  -> Supabase (sign-in + Postgres with row-level security)
 *   sample    -> /api/reading (a Vercel function that calls the Claude API)
 *   downloads -> a normal browser download
 * It also shows the sign-in screen and exposes window.ASTRO_BACKEND, which the app
 * uses for friend look-ups that the database keeps private.
 */
(() => {
  'use strict';
  const $ = (s, r = document) => r.querySelector(s);
  const esc = (t) => String(t ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  let sb = null, session = null, cfg = { supabaseUrl: '', supabaseAnonKey: '', ai: false };
  let plan = { pro: false, billing: false, known: false };
  let resolveReady;
  const ready = new Promise((r) => (resolveReady = r));

  /* ---------- storage: the small Firestore-like API the app uses ---------- */
  const fail = (error) => { if (error) { const e = new Error(error.message || 'Database error'); e.code = error.code; throw e; } };
  const uid = () => session && session.user && session.user.id;

  function userCollection() {
    const T = () => sb.from('user_docs');
    return {
      where(field, op, value) {
        if (op !== '==' || !['kind', 'cid'].includes(field)) throw new Error('Unsupported query');
        return {
          async get() {
            const { data, error } = await T().select('id,data').eq('user_id', uid()).eq(field, value);
            fail(error);
            return { docs: data.map((r) => ({ id: r.id, data: () => r.data })) };
          },
        };
      },
      doc(id) {
        return {
          async get() {
            const { data, error } = await T().select('data').eq('user_id', uid()).eq('id', id).maybeSingle();
            fail(error);
            return { exists: !!data, data: () => (data ? data.data : undefined) };
          },
          async set(obj) {
            const row = { user_id: uid(), id, kind: obj.kind ?? null, cid: obj.cid ?? null, data: obj, updated_at: new Date().toISOString() };
            const { error } = await T().upsert(row, { onConflict: 'user_id,id' });
            fail(error);
          },
          async delete() {
            const { error } = await T().delete().eq('user_id', uid()).eq('id', id);
            fail(error);
          },
        };
      },
    };
  }

  // Friend profiles: `profiles` holds username, code and who you've connected to;
  // `personas` holds the primary chart and is only readable by accepted (mutual) friends.
  const profiles = {
    async get() {
      const [p, c] = await Promise.all([
        sb.from('profiles').select('id,uname,code,conn,at'),
        sb.from('personas').select('id,chart'),
      ]);
      fail(p.error); fail(c.error);
      const charts = new Map(c.data.map((r) => [r.id, r.chart]));
      return {
        docs: p.data.map((r) => ({
          id: r.id,
          data: () => ({ uid: r.id, uname: r.uname, code: r.code, conn: r.conn || [], at: r.at, chart: charts.get(r.id) }),
        })),
      };
    },
    doc(id) {
      return {
        async set(d) {
          if (id !== uid()) throw new Error('You can only change your own profile');
          const r1 = await sb.from('profiles').upsert({ id, uname: d.uname, code: String(d.code), conn: d.conn || [], at: d.at || Date.now() });
          fail(r1.error);
          const r2 = await sb.from('personas').upsert({ id, chart: d.chart });
          fail(r2.error);
        },
        async delete() {
          if (id !== uid()) throw new Error('You can only change your own profile');
          fail((await sb.from('personas').delete().eq('id', id)).error);
          fail((await sb.from('profiles').delete().eq('id', id)).error);
        },
        async get() {
          const all = await profiles.get();
          const d = all.docs.find((x) => x.id === id);
          return { exists: !!d, data: () => (d ? d.data() : undefined) };
        },
      };
    },
  };

  // Friend groups: one row per person holding the groups they made and their replies
  // (accept, votes, extra ideas). `peers` lists the people who may read the row.
  const groups = {
    async get() {
      const { data, error } = await sb.from('group_docs').select('id,data');
      fail(error);
      return { docs: data.map((r) => ({ id: r.id, data: () => r.data })) };
    },
    doc(id) {
      return {
        async set(d) {
          if (id !== uid()) throw new Error('You can only change your own groups');
          const peers = [...new Set((d.peers || []).filter((x) => /^[0-9a-f-]{36}$/i.test(x)))];
          const { error } = await sb.from('group_docs').upsert({ id, data: d, peers, updated_at: new Date().toISOString() });
          fail(error);
        },
        async get() {
          const { data, error } = await sb.from('group_docs').select('data').eq('id', id).maybeSingle();
          fail(error);
          return { exists: !!data, data: () => (data ? data.data : undefined) };
        },
      };
    },
  };

  const db = {
    collection(path) {
      if (path === 'profiles') return profiles;
      if (path === 'groups') return groups;
      if (path === 'data/users/' + uid()) return userCollection();
      throw new Error('Unknown collection ' + path);
    },
    doc(path) {
      const m = /^profiles\/([^/]+)$/.exec(path);
      if (m) return profiles.doc(m[1]);
      const g = /^groups\/([^/]+)$/.exec(path);
      if (g) return groups.doc(g[1]);
      throw new Error('Unknown document ' + path);
    },
  };

  const user = {
    async id() { return uid() || null; },
    async me() { return { id: uid() || null, name: (session && session.user && session.user.email) || '' }; },
    async profiles() { return {}; },
    async isOwner() { return false; },
    async canEdit() { return false; },
    async can() { return null; },
  };

  /* ---------- Claude readings through /api/reading ---------- */
  const blobToB64 = (blob) => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1]); r.onerror = rej; r.readAsDataURL(blob); });
  async function shrink(blob) {
    // Keep each image well under the hosting request limit: scale big photos to 1600px JPEG.
    if (!/^image\//.test(blob.type || '') || blob.size < 900000) return blob;
    try {
      const bmp = await createImageBitmap(blob);
      const k = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
      const cv = document.createElement('canvas');
      cv.width = Math.round(bmp.width * k); cv.height = Math.round(bmp.height * k);
      cv.getContext('2d').drawImage(bmp, 0, 0, cv.width, cv.height);
      return await new Promise((r) => cv.toBlob((b) => r(b || blob), 'image/jpeg', 0.85));
    } catch { return blob; }
  }
  async function sample(input, opts = {}) {
    const body = { tier: opts.modelTier || 'default', images: [] };
    if (typeof input === 'string') body.prompt = input; else body.messages = input;
    for (const b of opts.images || []) { const s = await shrink(b); body.images.push({ type: s.type || 'image/png', data: await blobToB64(s) }); }
    const { data: { session: s } } = await sb.auth.getSession();
    const res = await fetch('/api/reading', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + (s ? s.access_token : '') },
      body: JSON.stringify(body),
      signal: opts.signal,
    });
    if (!res.ok) {
      const j = await res.json().catch(() => ({}));
      throw { code: j.code || (res.status === 429 ? 'rate_limited' : 'error'), message: j.message || 'The reading service is unavailable (' + res.status + ').' };
    }
    const reader = res.body.getReader(), dec = new TextDecoder();
    let raw = '', text = '';
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      raw += dec.decode(value, { stream: true });
      const cut = raw.indexOf('\u0000');
      const next = cut < 0 ? raw : raw.slice(0, cut);
      if (next !== text) { const delta = next.slice(text.length); text = next; if (opts.onText) opts.onText({ text, delta }); }
    }
    const cut = raw.indexOf('\u0000');
    let meta = {};
    if (cut >= 0) { try { meta = JSON.parse(raw.slice(cut + 1)); } catch {} }
    if (meta.error) throw { code: meta.code || 'error', message: meta.error, text };
    return { text, truncated: meta.stop === 'max_tokens' };
  }
  sample.limits = async () => ({ images: true });

  const downloads = {
    async save({ filename, data }) {
      const blob = data instanceof Blob ? data : new Blob([data], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob); a.download = filename || 'download';
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 30000);
    },
  };

  /* ---------- Pro plan (Stripe) through /api/billing ---------- */
  async function billing(action) {
    const { data: { session: s } } = await sb.auth.getSession();
    const res = await fetch('/api/billing', { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + (s ? s.access_token : '') }, body: JSON.stringify({ action }) });
    const j = await res.json().catch(() => ({}));
    if (!res.ok) throw { code: j.code || 'error', message: j.message || 'The payment service is unavailable.' };
    return j;
  }
  async function loadPlan() {
    if (!session) { plan = { pro: false, billing: !!cfg.billing, known: true }; return plan; }
    try { const j = await billing('status'); plan = { pro: !!j.pro, billing: !!j.billing, known: true }; }
    catch { plan = { pro: false, billing: !!cfg.billing, known: true }; }
    return plan;
  }
  // After paying, Stripe sends the user back to #pro=welcome. The webhook can take a few seconds,
  // so check the plan a few times before giving up.
  async function afterCheckout() {
    for (let i = 0; i < 8 && !plan.pro; i++) { await new Promise((r) => setTimeout(r, 1500)); await loadPlan(); }
    return plan.pro;
  }

  window.claude = {
    use: async (name) => {
      await ready;
      if (name === 'downloads') return downloads;
      if (name === 'db') return session ? db : null;
      if (name === 'user') return session ? user : null;
      if (name === 'sample') return session && cfg.ai && plan.pro ? sample : null;
      return null;
    },
  };

  window.ASTRO_BACKEND = {
    ready,
    signedIn: () => !!session,
    aiOn: () => !!cfg.ai,
    // Pro plan: Claude features need an active £1.50/month subscription.
    isPro: () => !!plan.pro,
    billingOn: () => !!(plan.billing || cfg.billing),
    refreshPlan: loadPlan,
    afterCheckout,
    async upgrade() { const j = await billing('checkout'); location.href = j.url; },
    async manage() { const j = await billing('portal'); location.href = j.url; },
    // Food and drink places from Geoapify, through /api/places so the key stays on the server
    placesOn: () => !!(cfg.places && session),
    async places(lat, lon, r, signal, kind = 'food') {
      const { data: { session: s } } = await sb.auth.getSession();
      const res = await fetch(`/api/places?kind=${kind}&lat=${lat}&lon=${lon}&r=${r}`, { headers: { authorization: 'Bearer ' + (s ? s.access_token : '') }, signal });
      if (!res.ok) throw new Error('places ' + res.status);
      const j = await res.json();
      return Array.isArray(j.elements) ? j.elements : [];
    },
    async findUser(uname, code) {
      const { data, error } = await sb.rpc('find_user', { p_uname: uname, p_code: String(code) });
      fail(error); return data || null;
    },
    async nameTaken(uname) {
      const { data, error } = await sb.rpc('username_taken', { p_uname: uname });
      fail(error); return !!data;
    },
    signOut: async () => { if (sb) await sb.auth.signOut(); localStorage.removeItem('astro:guest'); location.hash = ''; location.reload(); },
  };

  /* ---------- sign-in screen ---------- */
  const css = `.authx{position:fixed;inset:0;z-index:50;background:rgba(10,8,16,.92);display:grid;place-items:center;padding:20px;overflow:auto}
.authx .card{max-width:420px;width:100%;margin:0}.authx h2{margin:0 0 6px}.authx form{display:grid;gap:12px;margin-top:14px}
.authx .seg{margin-top:12px}.authx .lnk{background:none;border:0;color:var(--sup);padding:0;min-height:0;cursor:pointer;font:inherit;text-decoration:underline}
.authx .msg{min-height:1.2em}.authx .msg.bad{color:var(--acc);font-weight:600}.authx .msg.ok{color:var(--sup);font-weight:600}
.acctbtn{white-space:nowrap}.verifyc{text-align:left}.verifyc h2:focus{outline:none}.vic{width:56px;height:56px;border-radius:50%;display:grid;place-items:center;background:rgba(127,214,196,.15);color:var(--sup);margin-bottom:12px}.vsteps{margin:14px 0;padding-left:1.3em;display:grid;gap:6px}`;
  function gate(mode = 'in', note = '', email0 = '') {
    let box = $('#authx');
    if (!box) { box = document.createElement('div'); box.id = 'authx'; box.className = 'authx'; box.setAttribute('role', 'dialog'); box.setAttribute('aria-modal', 'true'); box.setAttribute('aria-labelledby', 'authT'); document.body.appendChild(box); }
    if (mode === 'verify') return verifyScreen(box, email0);
    const titles = { in: 'Sign in to Astrologist', up: 'Create your account', reset: 'Reset your password' };
    box.innerHTML = `<div class="card"><h2 id="authT">${titles[mode]}</h2>
      <p class="small muted" style="margin:0">An account keeps your charts and readings safe across devices and lets you connect with friends.</p>
      ${mode === 'in' || mode === 'up' ? `<div class="seg" role="group" aria-label="Account"><button type="button" data-m="in" aria-pressed="${mode === 'in'}">Sign in</button><button type="button" data-m="up" aria-pressed="${mode === 'up'}">Create account</button></div>` : ''}
      <form id="authF" novalidate>
        <label>Email<input type="email" id="authE" autocomplete="email" required></label>
        ${mode !== 'reset' ? `<label>Password<input type="password" id="authP" minlength="8" autocomplete="${mode === 'in' ? 'current-password' : 'new-password'}" required></label>` : ''}
        <button class="pri" type="submit">${{ in: 'Sign in', up: 'Create account', reset: 'Send reset link' }[mode]}</button>
        <p class="small msg" id="authM" role="status" aria-live="polite">${esc(note)}</p>
      </form>
      <p class="small" style="margin:8px 0 0">${mode === 'in' ? '<button type="button" class="lnk" data-m="reset">Forgot your password?</button>' : mode === 'reset' ? '<button type="button" class="lnk" data-m="in">Back to sign in</button>' : ''}</p>
      <hr style="border:0;border-top:1px solid var(--line);margin:16px 0"><button type="button" class="ghost" id="authGuest" style="width:100%">Continue without an account</button><p class="small muted" style="margin:6px 0 0">Charts are then kept in this browser only, and friends can only be added with persona codes.</p></div>`;
    const done = async () => { const { data } = await sb.auth.getSession(); session = data.session; await loadPlan(); box.remove(); const ab = $('#acctBtn'); if (ab) ab.remove(); accountButton(); resolveReady(); };
    const msg = (t, bad) => { const m = $('#authM'); m.textContent = t; m.className = 'small msg ' + (bad ? 'bad' : 'ok'); };
    box.querySelectorAll('[data-m]').forEach((b) => (b.onclick = () => gate(b.dataset.m)));
    const g = $('#authGuest');
    if (g) g.onclick = () => { localStorage.setItem('astro:guest', '1'); box.remove(); resolveReady(); };
    $('#authF').onsubmit = async (e) => {
      e.preventDefault();
      const email = $('#authE') ? $('#authE').value.trim() : '', pw = $('#authP') ? $('#authP').value : '';
      if ($('#authE') && !/^\S+@\S+\.\S+$/.test(email)) return msg('Please enter a valid email address.', 1);
      if ($('#authP') && pw.length < 8) return msg('Passwords need at least 8 characters.', 1);
      const btn = e.submitter || $('#authF button[type=submit]'); btn.disabled = true;
      try {
        if (mode === 'in') {
          const { error } = await sb.auth.signInWithPassword({ email, password: pw });
          if (error) {
            const code = error.code || '', m = error.message || '';
            if (code === 'email_not_confirmed' || /not confirmed|confirm/i.test(m)) return gate('verify', '', email);
            if (code === 'invalid_credentials' || /invalid login credentials/i.test(m)) return msg('The email or password is wrong. Check for typos or a saved password from another site, or use “Forgot your password?” below to set a new one.', 1);
            if (error.status === 429 || /rate limit|too many/i.test(m)) return msg('Too many sign-in attempts. Please wait a few minutes and try again.', 1);
            if (!error.status || /fetch|network/i.test(m)) return msg('Couldn’t reach the account service. Check your connection and try again.', 1);
            return msg('Sign-in failed: ' + m, 1);
          }
          return done();
        } else if (mode === 'up') {
          const { data, error } = await sb.auth.signUp({ email, password: pw, options: { emailRedirectTo: location.origin } });
          if (error) return msg(error.message, 1);
          if (!data.session) return gate('verify', '', email);
          return done();
        } else if (mode === 'reset') {
          const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: location.origin + '/reset.html' });
          if (error) return msg(error.message, 1);
          return msg('If that email has an account, a reset link is on its way. Open it on this device to choose a new password.');
        }
      } finally { btn.disabled = false; }
    };
    setTimeout(() => { const f = box.querySelector('input'); if (f) f.focus(); }, 30);
  }

  function verifyScreen(box, email) {
    box.setAttribute('aria-labelledby', 'authT');
    box.innerHTML = `<div class="card verifyc"><div class="vic" aria-hidden="true"><svg viewBox="0 0 24 24" width="30" height="30" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 6 9-6"/></svg></div>
      <h2 id="authT" tabindex="-1">Check your email to verify your account</h2>
      <p style="margin:6px 0 0">We sent a verification link to <strong>${esc(email || 'your email address')}</strong>.</p>
      <ol class="vsteps"><li>Open the email from Astrologist (it may come from Supabase Auth).</li><li>Click <strong>Confirm your mail</strong> in that email.</li><li>You'll come back here signed in. If not, sign in with your email and password.</li></ol>
      <p class="small muted" style="margin:0">Can't see it after a few minutes? Check your spam or junk folder, or send it again.</p>
      <div style="display:grid;gap:10px;margin-top:16px"><button type="button" class="pri" id="vIn">I've verified, sign in</button><button type="button" class="ghost" id="vRe"${email ? '' : ' disabled'}>Resend verification email</button></div>
      <p class="small msg" id="authM" role="status" aria-live="polite"></p>
      <p class="small" style="margin:4px 0 0"><button type="button" class="lnk" id="vBack">Use a different email</button></p></div>`;
    const msg = (t, bad) => { const m = $('#authM'); m.textContent = t; m.className = 'small msg ' + (bad ? 'bad' : 'ok'); };
    $('#vIn').onclick = () => { gate('in'); const e = $('#authE'); if (e && email) { e.value = email; $('#authP').focus(); } };
    $('#vBack').onclick = () => gate('up');
    $('#vRe').onclick = async (ev) => {
      const b = ev.currentTarget; b.disabled = true;
      try {
        const { error } = await sb.auth.resend({ type: 'signup', email, options: { emailRedirectTo: location.origin } });
        if (error) msg(/rate|seconds|too many/i.test(error.message) ? 'Please wait a minute before asking for another email.' : error.message, 1);
        else msg('Sent again. Check your inbox and spam folder.');
      } finally { setTimeout(() => (b.disabled = false), 30000); }
    };
    setTimeout(() => $('#authT').focus(), 30);
  }

  function accountButton() {
    const head = $('header.top'), nb = $('#navNew');
    if (!head || $('#acctBtn')) return;
    const b = document.createElement('button');
    b.id = 'acctBtn'; b.className = 'ghost acctbtn'; b.type = 'button';
    b.textContent = session ? 'Sign out' : 'Sign in';
    b.title = session ? 'Signed in as ' + session.user.email : 'Sign in to save charts to your account';
    b.onclick = () => (session ? window.ASTRO_BACKEND.signOut() : (localStorage.removeItem('astro:guest'), location.reload()));
    if (nb) nb.after(b); else head.appendChild(b);
  }

  async function start() {
    const st = document.createElement('style'); st.textContent = css; document.head.appendChild(st);
    try { cfg = await (await fetch('/api/config', { cache: 'no-store' })).json(); } catch {}
    if (!cfg.supabaseUrl || !cfg.supabaseAnonKey || !window.supabase) { resolveReady(); return; } // not configured: app runs browser-only
    // Reset links sent before the reset page existed land here: hand them to it with the token intact.
    if (/(^|[#&])type=recovery(&|$)/.test(location.hash)) { location.replace('/reset.html' + location.hash); return; }
    sb = window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseAnonKey, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true } });
    sb.auth.onAuthStateChange((ev, s) => {
      session = s;
      if (ev === 'PASSWORD_RECOVERY') location.replace('/reset.html');
    });
    const { data } = await sb.auth.getSession();
    session = data.session;
    const go = () => { accountButton(); };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', go); else go();
    if (session) { await loadPlan(); resolveReady(); return; }
    if (localStorage.getItem('astro:guest') === '1') { resolveReady(); return; }
    gate('in');
  }
  start();
})();
