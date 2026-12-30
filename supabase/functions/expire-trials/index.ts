import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { verifyWebhookAuth } from "../_shared/webhookSecurity.mjs";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-webhook-secret",
};

const jsonResponse = (body: Record<string, unknown>, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json", "Cache-Control": "no-store" },
  });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return jsonResponse({ error: "Method not allowed" }, 405);

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !serviceRoleKey) {
    console.error("expire-trials: missing required env vars");
    return jsonResponse({ error: "Server misconfiguration" }, 500);
  }

  const cronSecret = Deno.env.get("CRON_SECRET") ?? Deno.env.get("EDGE_WEBHOOK_SECRET");
  if (!cronSecret || !verifyWebhookAuth(req.headers, { sharedSecret: cronSecret })) {
    return jsonResponse({ error: "Forbidden" }, 403);
  }

  const supabaseAdmin = createClient(supabaseUrl, serviceRoleKey);

  try {
    const now = new Date().toISOString();

    const { data: expired, error: fetchErr } = await supabaseAdmin
      .from("restaurants")
      .select("id, name, trial_ends_at, status, subscription_status")
      .lt("trial_ends_at", now)
      .not("status", "in", "(active_paid,inactive)")
      .not("subscription_status", "in", "(active,expired,cancelled)");

    if (fetchErr) throw fetchErr;
    if (!expired || expired.length === 0) {
      return jsonResponse({ expired: 0, message: "No trials to expire" }, 200);
    }

    const ids = expired.map((r: { id: string }) => r.id);

    const { error: updateErr } = await supabaseAdmin
      .from("restaurants")
      .update({ status: "inactive", subscription_status: "expired" })
      .in("id", ids);

    if (updateErr) throw updateErr;

    const { data: adminRoles } = await supabaseAdmin
      .from("user_roles")
      .select("user_id, restaurant_id")
      .eq("role", "admin")
      .in("restaurant_id", ids);

    if (adminRoles && adminRoles.length > 0) {
      const notifications = adminRoles.map((r: { user_id: string; restaurant_id: string }) => ({
        user_id: r.user_id,
        restaurant_id: r.restaurant_id,
        title: "ট্রায়াল শেষ হয়েছে",
        message: "আপনার ফ্রি ট্রায়াল মেয়াদ শেষ হয়েছে। সেবা চালু রাখতে একটি প্ল্যান কিনুন।",
        type: "warning",
      }));
      await supabaseAdmin.from("notifications").insert(notifications);
    }

    console.log(`expire-trials: marked ${ids.length} restaurant(s) expired`, ids);
    return jsonResponse({ expired: ids.length, ids }, 200);
  } catch (err) {
    console.error("expire-trials error:", err);
    return jsonResponse({ error: "Internal server error" }, 500);
  }
});
