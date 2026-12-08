// Public settings the browser needs. The Supabase anon key is designed to be public:
// row-level security in the database decides what each signed-in user can read or write.
export default function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  res.status(200).json({
    supabaseUrl: process.env.SUPABASE_URL || '',
    supabaseAnonKey: process.env.SUPABASE_ANON_KEY || '',
    ai: Boolean(process.env.ANTHROPIC_API_KEY || process.env.CLAUDE_KEY),
    places: Boolean(process.env.GEOAPIFY_KEY),
    billing: Boolean(process.env.STRIPE_SECRET_KEY),
  });
}
