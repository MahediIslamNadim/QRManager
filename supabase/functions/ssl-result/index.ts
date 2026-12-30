import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import {
  buildSafePaymentRedirectUrl,
  sanitizeTranId,
} from "../_shared/adminValidation.mjs";

/**
 * ssl-result — browser redirect handler after SSLCommerz payment attempts.
 *
 * This endpoint is intentionally not authoritative for subscription activation.
 * SSLCommerz IPN is the server-to-server source of truth. The redirect only
 * reflects the current transaction state back to the React status page.
 */

const APP_BASE_URL = Deno.env.get("APP_BASE_URL") ?? "https://qrmanager.app";

const redirect = (status: string, params: Record<string, string> = {}) => {
  const location = buildSafePaymentRedirectUrl(APP_BASE_URL, status, params);
  return new Response(null, {
    status: 303,
    headers: {
      Location: location,
      "Cache-Control": "no-store",
    },
  });
};

Deno.serve(async (req) => {
  if (req.method !== "GET" && req.method !== "POST") {
    return redirect("failed", { reason: "method_not_allowed" });
  }

  const requestUrl = new URL(req.url);

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!supabaseUrl || !serviceRoleKey) {
      return redirect("failed", { reason: "server_error" });
    }

    const admin = createClient(supabaseUrl, serviceRoleKey);

    let formData: URLSearchParams;
    try {
      formData = req.method === "GET"
        ? requestUrl.searchParams
        : new URLSearchParams(await req.text());
    } catch {
      return redirect("failed", { reason: "parse_error" });
    }

    const tran_id = sanitizeTranId(formData.get("tran_id"));
    if (!tran_id) return redirect("failed", { reason: "invalid_tran_id" });
    const sslStatus = (formData.get("status") ?? requestUrl.searchParams.get("status") ?? "").toUpperCase();

    const { data: txn, error: txnErr } = await admin
      .from("ssl_transactions")
      .select("status")
      .eq("tran_id", tran_id)
      .maybeSingle();

    if (txnErr || !txn) return redirect("failed", { reason: "txn_not_found" });

    if (txn.status === "validated" || txn.status === "success") {
      return redirect("success", { tran_id });
    }

    if (txn.status === "failed" || txn.status === "invalid") {
      return redirect("failed", { tran_id });
    }

    if (txn.status === "cancelled") {
      return redirect("cancelled", { tran_id });
    }

    if (sslStatus === "CANCELLED" || sslStatus === "CANCEL") {
      return redirect("cancelled", { tran_id });
    }

    if (sslStatus === "FAILED" || sslStatus === "FAIL") {
      return redirect("failed", { tran_id });
    }

    return redirect("pending", { tran_id });
  } catch (err) {
    console.error("ssl-result error:", err);
    return redirect("failed", { reason: "server_error" });
  }
});
