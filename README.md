# Astrologist

An astrology platform covering Western, Vedic and Chinese astrology and numerology. It has personas, dashboards, in-depth readings written by Claude, compatibility, and friends.

It runs on:

- **Vercel**: hosts the site and two small server functions in `api/`.
- **Supabase**: provides sign-up, login and the database, with row-level security.
- **Claude API**: writes the in-depth readings and reads chart photos. This is optional, and the rest of the app works without it.

## What lives where

| Path | What it is |
|---|---|
| `index.html` | The whole app (UI, chart calculations, instant readings, dashboards, friends). |
| `platform.js` | Connects the app to Supabase (sign-in and storage), `/api/reading` (Claude) and browser downloads. |
| `api/config.js` | Gives the browser the public Supabase settings. |
| `api/reading.js` | Calls the Claude API with your secret key. Only signed-in users can use it. |
| `api/places.js` | Looks up food and drink places from Geoapify with your secret key. Only signed-in users can use it. |
| `supabase/schema.sql` | Creates the tables, security rules and friend look-up functions. |
| `supabase/groups.sql` | Adds the table for friend groups. Run it after `schema.sql`. |
| `lib/` | Bundled libraries: the Astronomy Engine ephemeris, jsPDF, PDF.js and supabase-js. |
| `places/` | Birth-place search data (GeoNames, CC BY 4.0). |

## Setup (about 15 minutes)

### 1. Supabase

1. Create a free project at [supabase.com](https://supabase.com).
2. Open **SQL Editor → New query**, paste everything from `supabase/schema.sql`, and press **Run**. Then do the same with `supabase/groups.sql`.
3. Open **Authentication → Sign In / Providers** and make sure **Email** is enabled.
   - Leave **Confirm email** on if you want people to verify their address.
4. Open **Authentication → URL Configuration**. Set **Site URL** to your Vercel address once you have it (step 2), for example `https://astrologist.vercel.app`. Under **Redirect URLs**, add `https://astrologist.vercel.app/reset.html` (or `https://*.vercel.app/**` to cover preview deployments too) so password reset links open the reset page at `/reset.html`.
5. Open **Project Settings → API** and copy two values for step 2:
   - the **Project URL**;
   - the **anon public** key.

### 2. Vercel

1. Sign in at [vercel.com](https://vercel.com) with GitHub, then choose **Add New → Project** and import this repository.
2. Leave the framework preset as **Other**. There is no build step.
3. Under **Environment Variables**, add:

| Name | Value |
|---|---|
| `SUPABASE_URL` | Your Supabase Project URL |
| `SUPABASE_ANON_KEY` | Your Supabase anon public key |
| `ANTHROPIC_API_KEY` (or `CLAUDE_KEY`) | *(optional)* A Claude API key from [console.anthropic.com](https://console.anthropic.com). It enables in-depth readings and chart-photo reading. |
| `GEOAPIFY_KEY` | *(optional)* A free key from [myprojects.geoapify.com](https://myprojects.geoapify.com) (3,000 requests a day). Groups then load cafés, restaurants, pubs and bars from Geoapify, with the free OpenStreetMap servers as a backup. |
| `ANTHROPIC_MODEL` | *(optional)* The model for in-depth reports and chart-photo reading. The default is `claude-opus-5-5`. |
| `ANTHROPIC_MODEL_LIGHT` | *(optional)* The model for horoscopes, report summaries and group ideas. The default is `claude-sonnet-5-5`, at half the price. |

4. Press **Deploy**. Every push to `main` redeploys automatically, and other branches get preview links.

### 3. Pro plan (£1.50 a month, through Stripe)

Everything written by Claude (in-depth readings and reports, chart-photo reading, Claude's extra group ideas) is only available to members of Astrologist Pro. The quick readings, charts, horoscopes and groups stay free.

1. In Supabase, open **SQL Editor → New query**, paste everything from `supabase/pro.sql` and press **Run**.
2. In Supabase, open **Project Settings → API keys** and copy the **service_role** (secret) key.
3. In Stripe, open **Developers → API keys** and copy the **Secret key** (`sk_live_…`, or `sk_test_…` while testing).
4. In Stripe, open **Developers → Webhooks → Add destination**. Use the endpoint `https://<your site>/api/stripe-webhook` and choose these events: `checkout.session.completed`, `customer.subscription.created`, `customer.subscription.updated`, `customer.subscription.deleted`. Copy the **Signing secret** (`whsec_…`).
5. In Stripe, open **Settings → Billing → Customer portal** and switch it on, so members can update their card or cancel.
6. Add these in Vercel under **Settings → Environment Variables**, then redeploy:

| Name | Value |
|---|---|
| `STRIPE_SECRET_KEY` | Stripe secret key |
| `STRIPE_WEBHOOK_SECRET` | Webhook signing secret |
| `SUPABASE_SERVICE_ROLE_KEY` | Supabase service_role key. Server only: the webhook uses it to record subscriptions. |
| `STRIPE_PRICE_ID` | *(optional)* A Stripe price (`price_…`). Without it, checkout charges £1.50 a month for "Astrologist Pro". |
| `PRO_EMAILS` | *(optional)* Comma-separated emails that get Pro free, for you and testers. |
| `SITE_URL` | *(optional)* Your public address, for example `https://astrologist.vercel.app`, used for the return links from Stripe. |

Until `STRIPE_SECRET_KEY` is set, the Pro card says sign-up opens soon, and only `PRO_EMAILS` accounts can use Claude.

### Costs to know about

- Vercel's free Hobby plan is for personal, non-commercial use, so taking Pro payments needs a paid Vercel plan. Its time limit on functions can cut off very long in-depth readings. If that happens, upgrade the plan or lower `max_tokens` in `api/reading.js`.
- The Supabase free tier is plenty for a small group of users.
- The Claude API is billed per use. Only Pro members can trigger it, but there is no per-user limit yet. Keep an eye on usage in the Anthropic Console, and set a spend limit there.

## How privacy works

- Each user's charts, readings and settings are stored in `user_docs`. The database only lets that user read or change them.
- A friend profile (username, 4-digit code, connections) is visible only to:
  - its owner;
  - people the owner has sent a request to;
  - people who have sent the owner a request.
- A **primary persona** (in `personas`) is readable only by its owner and by **mutual** friends, meaning both people have connected.
- Adding a friend needs their exact username and code (`find_user`). There is no way to browse other accounts.
- Usernames can't be changed once set, and a database trigger enforces this.
- Full names and birthplaces are never copied into the shared persona.

## Local development

Serve the folder with any static server to run the app in "browser only" mode, with no account and charts saved in the browser. To test sign-in and readings locally, install the [Vercel CLI](https://vercel.com/docs/cli) and run `vercel dev` with the same environment variables in a `.env.local` file. Never commit that file.

## Chart accuracy test

`npm test` (or `node --test tests/chart-accuracy.test.mjs`) checks the BaZi pillars, Luck Pillars, hidden stems and Ten Gods against 60 charts from the lunar_python library (`tests/make-bazi-reference.py`), and the chart maths against 12 reference charts calculated independently with the Swiss Ephemeris: tropical planet positions and retrograde flags (within 1′), Ascendant and Midheaven (within 1′), Placidus house cusps (within 2′), the Lahiri ayanamsa (within 1′) and Moon nakshatra, Life Path numbers and the Chinese zodiac animal. It runs automatically on every push and pull request (GitHub Actions). To rebuild the reference data, run `python tests/make-reference.py` after `pip install pyswisseph lunarcalendar`.
