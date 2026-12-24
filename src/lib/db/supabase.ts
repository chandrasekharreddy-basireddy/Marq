import { createClient, SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "./database.types";

let cachedAdminClient: SupabaseClient<Database> | null = null;

export function isDemoMode(): boolean {
  // Hard-block Demo Mode in Vercel production deployments
  if (process.env.VERCEL_ENV === "production") {
    return false;
  }
  if (process.env.NODE_ENV === "production" && process.env.MARQ_ALLOW_DEMO_IN_PREVIEW !== "true") {
    return false;
  }
  if (process.env.NEXT_PUBLIC_DEMO_MODE === "true") {
    return true;
  }
  return !process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY;
}

export function getSupabaseAdmin(): SupabaseClient<Database> {
  if (cachedAdminClient) return cachedAdminClient;
  const url = process.env.SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) {
    throw new Error("SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be configured on the server.");
  }
  cachedAdminClient = createClient<Database>(url, serviceKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });
  return cachedAdminClient;
}
