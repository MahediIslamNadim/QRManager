import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import {
  sanitizeEmailSubject,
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

const escapeHtml = (value: unknown) =>
  String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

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
    const resendApiKey = Deno.env.get("RESEND_API_KEY");
    const sharedSecret = Deno.env.get("EDGE_WEBHOOK_SECRET");

    if (!supabaseUrl || !serviceRoleKey) {
      return jsonResponse({ error: "Server misconfiguration" }, 500);
    }
    if (!verifyWebhookAuth(req.headers, { sharedSecret, serviceRoleKey })) {
      return jsonResponse({ error: "Unauthorized" }, 401);
    }
    if (!resendApiKey) {
      return jsonResponse({ skipped: true, reason: "RESEND_API_KEY not configured" }, 200);
    }

    let payload: unknown;
    try {
      payload = await req.json();
    } catch {
      return jsonResponse({ error: "Invalid JSON" }, 400);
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

    const { data: restaurant } = await supabaseAdmin
      .from("restaurants")
      .select("name, notification_email, notify_email")
      .eq("id", restaurantId)
      .single();

    if (!restaurant?.notify_email || !restaurant?.notification_email) {
      return jsonResponse({ skipped: true }, 200);
    }

    const { data: orderRow } = await supabaseAdmin
      .from("orders")
      .select("restaurant_tables(name), order_items(name, quantity, price)")
      .eq("id", orderId)
      .single();

    const restaurantName = escapeHtml(restaurant.name);
    const shortOrderId = escapeHtml(orderId.slice(0, 8).toUpperCase());
    const tableName = escapeHtml((orderRow as any)?.restaurant_tables?.name || "N/A");
    const items = ((orderRow as any)?.order_items || []) as { name: string; quantity: number; price: number }[];
    const itemRows = items
      .map((i) => {
        const quantity = Number(i.quantity || 0);
        const price = Number(i.price || 0);
        return `<tr><td style="padding:4px 8px">${escapeHtml(i.name)}</td><td style="padding:4px 8px;text-align:right">${quantity}x</td><td style="padding:4px 8px;text-align:right">৳${price * quantity}</td></tr>`;
      })
      .join("");
    const time = new Date().toLocaleTimeString("en-BD", {
      hour: "2-digit",
      minute: "2-digit",
      timeZone: "Asia/Dhaka",
    });

    const html = `<!DOCTYPE html><html><body style="font-family:Arial,sans-serif;background:#f5f5f5;padding:20px">
<div style="max-width:480px;margin:0 auto;background:#fff;border-radius:12px;overflow:hidden;box-shadow:0 2px 8px rgba(0,0,0,.1)">
  <div style="background:#f97316;padding:20px 24px">
    <h2 style="margin:0;color:#fff;font-size:20px">🍽️ নতুন অর্ডার!</h2>
    <p style="margin:4px 0 0;color:rgba(255,255,255,.85);font-size:13px">${restaurantName}</p>
  </div>
  <div style="padding:20px 24px">
    <table style="width:100%;border-collapse:collapse;margin-bottom:16px">
      <tr><td style="padding:6px 0;color:#666;font-size:13px">অর্ডার ID</td><td style="padding:6px 0;font-weight:700;text-align:right">#${shortOrderId}</td></tr>
      <tr><td style="padding:6px 0;color:#666;font-size:13px">টেবিল</td><td style="padding:6px 0;font-weight:700;text-align:right">${tableName}</td></tr>
      <tr><td style="padding:6px 0;color:#666;font-size:13px">সময়</td><td style="padding:6px 0;text-align:right">${time}</td></tr>
    </table>
    <table style="width:100%;border-collapse:collapse;border:1px solid #eee;border-radius:8px;margin-bottom:16px">
      <thead><tr style="background:#f9f9f9"><th style="padding:8px;text-align:left;font-size:12px;color:#666">আইটেম</th><th style="padding:8px;font-size:12px;color:#666">পরিমাণ</th><th style="padding:8px;font-size:12px;color:#666">মূল্য</th></tr></thead>
      <tbody>${itemRows}</tbody>
    </table>
    <div style="background:#fff7ed;border:1px solid #fed7aa;border-radius:8px;padding:12px 16px;text-align:center">
      <span style="font-size:22px;font-weight:800;color:#f97316">৳${total}</span>
      <span style="font-size:13px;color:#c2410c;display:block;margin-top:2px">মোট</span>
    </div>
  </div>
  <div style="padding:12px 24px;background:#f9f9f9;text-align:center;font-size:11px;color:#999">QRManager · qrmanager.app</div>
</div></body></html>`;

    const subject = sanitizeEmailSubject(`🍽️ নতুন অর্ডার — ${restaurant.name ?? "Restaurant"} — ৳${total}`);

    const resendRes = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${resendApiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: "QRManager <noreply@qrmanager.app>",
        to: [restaurant.notification_email],
        subject,
        html,
      }),
      signal: AbortSignal.timeout(15000),
    });

    const resendData = await resendRes.json().catch(() => ({}));
    return jsonResponse(
      { success: resendRes.ok, status: resendRes.status, data: resendData },
      resendRes.ok ? 200 : 502
    );
  } catch (err) {
    console.error("notify-email error:", err);
    return jsonResponse({ error: "Internal server error" }, 500);
  }
});
