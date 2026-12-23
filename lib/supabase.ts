import "server-only";
import { createClient } from "@supabase/supabase-js";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url) throw new Error("Nedostaje NEXT_PUBLIC_SUPABASE_URL");
if (!serviceKey) throw new Error("Nedostaje SUPABASE_SERVICE_ROLE_KEY");

export const supabase = createClient(url, serviceKey, {
  auth: { persistSession: false, autoRefreshToken: false }
});