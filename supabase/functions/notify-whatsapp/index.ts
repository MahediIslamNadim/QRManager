import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import {
  buildCallMeBotUrl,
  normalizeBdPhone,
  verifyWebhookAuth,
} from "../_shared/webhookSecurity.mjs";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-webhook-secret",
};

const jsonResponse = (body: Record<string, unknown>, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json", "Cache-Control": "no-store" },
  });

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }
  if (req.method !== "POST") {
    return jsonResponse({ error: "Method not allowed" }, 405);
  }

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    const sharedSecret = Deno.env.get("EDGE_WEBHOOK_SECRET");
    if (!supabaseUrl || !serviceRoleKey) {
      console.error("notify-whatsapp: missing required env vars");
      return jsonResponse({ error: "Server misconfiguration" }, 500);
    }
    if (!verifyWebhookAuth(req.headers, { sharedSecret, serviceRoleKey })) {
      return jsonResponse({ error: "Unauthorized" }, 401);
    }

    let payload: unknown;
    try {
      payload = await req.json();
    } catch {
      return jsonResponse({ error: "Invalid JSON body" }, 400);
    }

    const record = (payload as { record?: Record<string, unknown> })?.record;
    if (!record || typeof record !== "object") {
      return jsonResponse({ error: "no record" }, 400);
    }

    const restaurantId = typeof record.restaurant_id === "string" ? record.restaurant_id.trim() : "";
    const orderId = typeof record.id === "string" ? record.id.trim() : "";
    const rawTotal = Number(record.total ?? 0);
    const total = Number.isFinite(rawTotal) && rawTotal >= 0 ? rawTotal : 0;

    if (!restaurantId || !orderId) {
      return jsonResponse({ error: "Missing restaurant_id or order id" }, 400);
    }

    const supabaseAdmin = createClient(supabaseUrl, serviceRoleKey);

    const { data: restaurant, error: restError } = await supabaseAdmin
      .from("restaurants")
      .select("name, phone, whatsapp_api_key, notify_new_order")
      .eq("id", restaurantId)
      .single();

    if (restError || !restaurant) {
      return jsonResponse({ error: "restaurant not found" }, 404);
    }

    if (!restaurant.notify_new_order || !restaurant.whatsapp_api_key || !restaurant.phone) {
      return jsonResponse({ skipped: true }, 200);
    }

    const phone = normalizeBdPhone(restaurant.phone);
    if (!phone) {
      return jsonResponse({ skipped: true, reason: "invalid_phone" }, 200);
    }

    const { data: orderRow } = await supabaseAdmin
      .from("orders")
      .select("restaurant_tables(name)")
      .eq("id", orderId)
      .single();

    const tableName = (orderRow as any)?.restaurant_tables?.name || "N/A";
    const message =
      `🍽️ নতুন অর্ডার!\n` +
      `রেস্টুরেন্ট: ${restaurant.name}\n` +
      `টেবিল: ${tableName}\n` +
      `মোট: ৳${total}\n` +
      `অর্ডার ID: #${orderId.slice(0, 6).toUpperCase()}\n` +
      `⏰ ${new Date().toLocaleTimeString("bn-BD", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Dhaka" })}`;

    const callMeBotUrl = buildCallMeBotUrl(phone, message, restaurant.whatsapp_api_key);
    const response = await fetch(callMeBotUrl, { signal: AbortSignal.timeout(15000) });
    const text = await response.text();

    return jsonResponse(
      { success: response.ok, status: response.status, body: text },
      response.ok ? 200 : 502
    );
  } catch (err) {
    console.error("notify-whatsapp error:", err);
    return jsonResponse({ error: "Internal server error" }, 500);
  }
});
