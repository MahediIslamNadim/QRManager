import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import {
  ALLOWED_STAFF_ROLES,
  isValidUuid,
  sanitizeProfileField,
} from "../_shared/adminValidation.mjs";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version",
};

const STAFF_ROLES = ALLOWED_STAFF_ROLES;

const jsonResponse = (body: Record<string, unknown>, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json", "Cache-Control": "no-store" },
  });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  if (req.method !== "POST") {
    return jsonResponse({ error: "Method not allowed" }, 405);
  }

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
    if (!supabaseUrl || !serviceRoleKey || !anonKey) {
      return jsonResponse({ error: "Server configuration error" }, 500);
    }

    const authHeader = req.headers.get("Authorization");
    if (!authHeader) {
      return jsonResponse({ error: "Unauthorized" }, 401);
    }

    const adminClient = createClient(supabaseUrl, serviceRoleKey);
    const anonClient = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: authHeader } },
    });

    const {
      data: { user: caller },
    } = await anonClient.auth.getUser();

    if (!caller) {
      return jsonResponse({ error: "Unauthorized" }, 401);
    }

    const { data: isSuperAdmin } = await adminClient.rpc("has_role", {
      _user_id: caller.id,
      _role: "super_admin",
    });

    if (!isSuperAdmin) {
      return jsonResponse({ error: "Permission denied - Super admin only" }, 403);
    }

    let body: { action?: unknown; user_id?: unknown; updates?: Record<string, unknown> };
    try {
      body = await req.json();
    } catch {
      return jsonResponse({ error: "Invalid JSON body" }, 400);
    }

    const { action, user_id, updates } = body;

    if (!isValidUuid(user_id)) {
      return jsonResponse({ error: "Valid user_id (UUID) required" }, 400);
    }

    if (action === "delete" && user_id === caller.id) {
      return jsonResponse({ error: "Cannot delete yourself" }, 400);
    }

    const { data: targetIsSuperAdmin } = await adminClient.rpc("has_role", {
      _user_id: user_id,
      _role: "super_admin",
    });

    if (action === "delete") {
      if (targetIsSuperAdmin) {
        return jsonResponse({ error: "Cannot delete a super_admin account" }, 403);
      }

      console.log("Deleting user:", user_id);

      try {
        const { data: ownedRestaurants, error: ownerCheckErr } = await adminClient
          .from("restaurants")
          .select("id")
          .eq("owner_id", user_id)
          .limit(1);

        if (ownerCheckErr) {
          console.error("Owner lookup failed:", ownerCheckErr.message);
          return jsonResponse({ error: ownerCheckErr.message }, 500);
        }

        if (ownedRestaurants?.length) {
          return jsonResponse(
            { error: "This user owns one or more restaurants. Transfer ownership before deleting the account." },
            400,
          );
        }

        const { error: notifErr } = await adminClient.from("notifications").delete().eq("user_id", user_id);
        if (notifErr) console.log("Notifications delete error (may be ok):", notifErr.message);

        const { error: roleErr } = await adminClient.from("user_roles").delete().eq("user_id", user_id);
        if (roleErr) console.log("Role delete error (may be ok):", roleErr.message);

        const { error: staffErr } = await adminClient.from("staff_restaurants").delete().eq("user_id", user_id);
        if (staffErr) console.log("Staff delete error (may be ok):", staffErr.message);

        const { error: profileErr } = await adminClient.from("profiles").delete().eq("id", user_id);
        if (profileErr) console.log("Profile delete error (may be ok):", profileErr.message);

        const { error: deleteErr } = await adminClient.auth.admin.deleteUser(user_id);
        if (deleteErr) {
          console.error("Auth user delete error:", deleteErr.message);
          return jsonResponse({ error: deleteErr.message }, 500);
        }

        console.log("User deleted successfully:", user_id);
        return jsonResponse({ success: true, message: "User deleted" });
      } catch (err: unknown) {
        console.error("Delete operation failed:", err);
        return jsonResponse({ error: (err as Error).message || "Delete failed" }, 500);
      }
    }

    if (action === "update") {
      if (!updates || typeof updates !== "object") {
        return jsonResponse({ error: "Updates payload is required" }, 400);
      }

      const safeFullName = sanitizeProfileField(updates.full_name, 120);
      const safePhone = sanitizeProfileField(updates.phone, 32);

      if (safeFullName || safePhone) {
        const profileUpdates: Record<string, string> = {};
        if (safeFullName) profileUpdates.full_name = safeFullName;
        if (safePhone) profileUpdates.phone = safePhone;

        const { error: profileErr } = await adminClient.from("profiles").update(profileUpdates).eq("id", user_id);
        if (profileErr) {
          console.error("Profile update failed:", profileErr.message);
          return jsonResponse({ error: profileErr.message }, 500);
        }
      }

      if (updates.role !== undefined) {
        if (typeof updates.role !== "string" || !STAFF_ROLES.includes(updates.role as (typeof STAFF_ROLES)[number])) {
          return jsonResponse({ error: "Invalid role" }, 400);
        }

        if (user_id === caller.id) {
          return jsonResponse({ error: "Cannot change your own role" }, 400);
        }

        if (targetIsSuperAdmin) {
          return jsonResponse({ error: "Cannot demote or alter a super_admin role" }, 403);
        }

        const { data: ownedRestaurants, error: ownerCheckErr } = await adminClient
          .from("restaurants")
          .select("id")
          .eq("owner_id", user_id)
          .limit(1);

        if (ownerCheckErr) {
          console.error("Owner lookup failed:", ownerCheckErr.message);
          return jsonResponse({ error: ownerCheckErr.message }, 500);
        }

        if (ownedRestaurants?.length) {
          if (updates.role !== "admin") {
            return jsonResponse(
              { error: "Restaurant owners must remain admin. Transfer ownership before changing this role." },
              400,
            );
          }
        } else {
          const { data: staffAssignments, error: staffErr } = await adminClient
            .from("staff_restaurants")
            .select("restaurant_id")
            .eq("user_id", user_id);

          if (staffErr) {
            console.error("Staff lookup failed:", staffErr.message);
            return jsonResponse({ error: staffErr.message }, 500);
          }

          if (!staffAssignments?.length) {
            return jsonResponse({ error: "No restaurant staff assignment found for this user." }, 400);
          }

          if (staffAssignments.length > 1) {
            return jsonResponse(
              { error: "This user has multiple restaurant assignments. Update the role from the restaurant staff management screen." },
              400,
            );
          }

          const restaurantId = staffAssignments[0].restaurant_id;

          const { error: deleteRoleErr } = await adminClient
            .from("user_roles")
            .delete()
            .eq("user_id", user_id)
            .in("role", STAFF_ROLES as unknown as string[]);

          if (deleteRoleErr) {
            console.error("User role cleanup failed:", deleteRoleErr.message);
            return jsonResponse({ error: deleteRoleErr.message }, 500);
          }

          const { error: upsertRoleErr } = await adminClient
            .from("user_roles")
            .upsert(
              {
                user_id,
                role: updates.role,
                restaurant_id: restaurantId,
              },
              { onConflict: "user_id,role" },
            );

          if (upsertRoleErr) {
            console.error("User role sync failed:", upsertRoleErr.message);
            return jsonResponse({ error: upsertRoleErr.message }, 500);
          }

          const { error: roleErr } = await (adminClient.from("staff_restaurants") as any)
            .update({ role: updates.role })
            .eq("user_id", user_id)
            .eq("restaurant_id", restaurantId);

          if (roleErr) {
            console.error("Role update failed:", roleErr.message);
            return jsonResponse({ error: roleErr.message }, 500);
          }
        }
      }

      return jsonResponse({ success: true, message: "User updated" });
    }

    return jsonResponse({ error: "Invalid action" }, 400);
  } catch (err: unknown) {
    return jsonResponse({ error: (err as Error).message }, 500);
  }
});
