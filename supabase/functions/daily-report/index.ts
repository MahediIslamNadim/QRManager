import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import {
  buildSafeCallMeBotUrl,
  isValidUuid,
  normalizeBdMobile,
  summarizeDailyOrders,
  verifyCronWebhookAuth,
} from "../_shared/trialAndReportHelpers.mjs";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-webhook-secret",
};

const jsonResponse = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: {
      ...corsHeaders,
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
    },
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
      console.error("daily-report: missing required env vars");
      return jsonResponse({ error: "Server misconfiguration" }, 500);
    }
    if (!verifyCronWebhookAuth(req.headers, { sharedSecret, serviceRoleKey })) {
      return jsonResponse({ error: "Unauthorized" }, 401);
    }

    const supabaseAdmin = createClient(supabaseUrl, serviceRoleKey);

    // Get target restaurant_id from body (manual trigger) or process ALL active restaurants (cron)
    let targetRestaurantId: string | null = null;
    try {
      const body = await req.json();
      if (body?.restaurant_id !== undefined && body?.restaurant_id !== null && body?.restaurant_id !== "") {
        if (!isValidUuid(body.restaurant_id)) {
          return jsonResponse({ error: "Invalid restaurant_id (UUID expected)" }, 400);
        }
        targetRestaurantId = body.restaurant_id.trim();
      }
    } catch {
      /* no body — cron mode */
    }

    // Fetch active restaurants with WhatsApp notify enabled
    const query = supabaseAdmin
      .from("restaurants")
      .select("id, name, phone, whatsapp_api_key, notify_daily_report")
      .eq("notify_daily_report", true)
      .eq("status", "active_paid")
      .not("whatsapp_api_key", "is", null)
      .not("phone", "is", null);

    const finalQuery = targetRestaurantId
      ? query.eq("id", targetRestaurantId)
      : query;

    const { data: restaurants, error: restError } = await finalQuery;
    if (restError) throw restError;

    const results: { id: string; success: boolean; error?: string }[] = [];

    for (const restaurant of restaurants || []) {
      try {
        const phone = normalizeBdMobile(restaurant.phone);
        if (!phone) {
          results.push({ id: restaurant.id, success: false, error: "invalid_phone" });
          continue;
        }

        // Today's date range (Bangladesh timezone = UTC+6)
        const now = new Date();
        const bdOffset = 6 * 60 * 60 * 1000;
        const bdNow = new Date(now.getTime() + bdOffset);
        const todayBD = bdNow.toISOString().split("T")[0];

        const { data: orders } = await supabaseAdmin
          .from("orders")
          .select("id, total, status")
          .eq("restaurant_id", restaurant.id)
          .gte("created_at", `${todayBD}T00:00:00+06:00`)
          .lte("created_at", `${todayBD}T23:59:59+06:00`);

        const {
          totalOrders,
          totalRevenue,
          avgOrder,
          validOrderIds,
        } = summarizeDailyOrders(orders || []);

        // Top items for today (excluding cancelled/rejected orders)
        let topItemText = "";
        if (validOrderIds.length > 0) {
          const { data: items } = await supabaseAdmin
            .from("order_items")
            .select("name, quantity")
            .in("order_id", validOrderIds);

          const itemMap: Record<string, number> = {};
          (items || []).forEach((i: { name: string; quantity: number }) => {
            const qty = Number(i.quantity || 0);
            if (i.name && Number.isFinite(qty) && qty > 0) {
              itemMap[i.name] = (itemMap[i.name] || 0) + qty;
            }
          });
          const topItems = Object.entries(itemMap)
            .sort((a, b) => b[1] - a[1])
            .slice(0, 3);
          topItemText = topItems.map(([name, qty]) => `${name} (${qty})`).join(", ");
        }

        // Build WhatsApp message
        const bdDate = bdNow.toLocaleDateString("en-BD", {
          day: "2-digit",
          month: "short",
          year: "numeric",
          timeZone: "UTC",
        });
        const message =
          `📊 দৈনিক রিপোর্ট — ${restaurant.name}\n` +
          `তারিখ: ${bdDate}\n` +
          `━━━━━━━━━━━━━━\n` +
          `🛒 মোট অর্ডার: ${totalOrders}টি\n` +
          `💰 মোট আয়: ৳${totalRevenue}\n` +
          `📈 গড় অর্ডার: ৳${avgOrder}\n` +
          (topItemText ? `🍽️ সেরা আইটেম: ${topItemText}\n` : "") +
          `━━━━━━━━━━━━━━\n` +
          `🔧 পরিচালিত: QRManager`;

        const callMeBotUrl = buildSafeCallMeBotUrl(phone, message, restaurant.whatsapp_api_key);
        const res = await fetch(callMeBotUrl, { signal: AbortSignal.timeout(15000) });

        results.push({ id: restaurant.id, success: res.ok });
      } catch (err) {
        console.error(`daily-report restaurant ${restaurant.id} error:`, err);
        results.push({ id: restaurant.id, success: false, error: "delivery_failed" });
      }
    }

    return jsonResponse({ processed: results.length, results }, 200);
  } catch (err) {
    console.error("daily-report error:", err);
    return jsonResponse({ error: "Internal server error" }, 500);
  }
});
