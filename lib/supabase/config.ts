/** True when Supabase Auth/Storage env vars are present. */
export function authConfigured(): boolean {
  return Boolean(process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY);
}
export const AVATAR_BUCKET = "avatars";
