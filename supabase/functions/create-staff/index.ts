import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import {
  ALLOWED_STAFF_ROLES,
  isValidUuid,
  normalizeEmail,
  sanitizeProfileField,
  validateStaffAction,
  validateStaffPassword,
} from "../_shared/adminValidation.mjs";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version",
};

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

    // callerClient uses ANON key + auth header so RLS policies apply
    const callerClient = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: authHeader } },
    });

    // adminClient uses service role key only for privileged auth.admin.createUser
    const adminClient = createClient(supabaseUrl, serviceRoleKey);

    const { data: { user: caller } } = await callerClient.auth.getUser();
    if (!caller) {
      return jsonResponse({ error: "Unauthorized" }, 401);
    }

    // Check caller has admin or super_admin role (respects RLS)
    const { data: callerRoles } = await callerClient
      .from("user_roles")
      .select("role")
      .eq("user_id", caller.id);

    const isAdmin = callerRoles?.some((r) => r.role === "admin" || r.role === "super_admin");
    if (!isAdmin) {
      return jsonResponse({ error: "Permission denied" }, 403);
    }

    let parsed: {
      action?: unknown;
      email?: unknown;
      password?: unknown;
      full_name?: unknown;
      role?: unknown;
      restaurant_id?: unknown;
      user_id?: unknown;
    };
    try {
      parsed = await req.json();
    } catch {
      return jsonResponse({ error: "Invalid JSON body" }, 400);
    }

    const { action, email, password, full_name, role, restaurant_id, user_id } = parsed;
    const requestedAction = validateStaffAction(action);
    if (!requestedAction) {
      return jsonResponse({ error: "Invalid action. Expected 'add' or 'remove'." }, 400);
    }

    const allowedRoles = ALLOWED_STAFF_ROLES;

    if (requestedAction === "remove") {
      if (!isValidUuid(user_id)) {
        return jsonResponse({ error: "Valid user_id (UUID) is required" }, 400);
      }
      if (user_id === caller.id) {
        return jsonResponse({ error: "You cannot remove yourself from the restaurant" }, 400);
      }
    }

    let normalizedEmail = "";
    if (requestedAction === "add") {
      if (typeof email !== "string" || typeof role !== "string") {
        return jsonResponse({ error: "Missing required fields" }, 400);
      }
      const validEmail = normalizeEmail(email);
      if (!validEmail) {
        return jsonResponse({ error: "Valid email address is required" }, 400);
      }
      normalizedEmail = validEmail;

      if (!allowedRoles.includes(role as (typeof allowedRoles)[number])) {
        return jsonResponse({ error: "Invalid role" }, 400);
      }
    }

    const desiredRole = requestedAction === "add"
      ? (role as (typeof allowedRoles)[number])
      : null;

    // super_admin may pass any restaurant_id; admin must own theirs
    const isSuperAdmin = callerRoles?.some((r) => r.role === "super_admin");
    let restId: string | undefined;

    if (isSuperAdmin && restaurant_id !== undefined && restaurant_id !== null && restaurant_id !== "") {
      if (!isValidUuid(restaurant_id)) {
        return jsonResponse({ error: "Invalid restaurant_id" }, 400);
      }
      const { data: targetRest } = await callerClient
        .from("restaurants")
        .select("id")
        .eq("id", restaurant_id)
        .single();
      if (!targetRest) {
        return jsonResponse({ error: "Restaurant not found" }, 404);
      }
      restId = restaurant_id;
    } else {
      // Regular admin: resolve either owned restaurant or assigned admin restaurant
      const { data: callerRest } = await callerClient
        .from("restaurants")
        .select("id")
        .eq("owner_id", caller.id)
        .limit(1)
        .maybeSingle();

      if (callerRest?.id) {
        restId = callerRest.id;
      } else {
        const { data: adminStaffLink, error: adminStaffErr } = await (callerClient
          .from("staff_restaurants") as any)
          .select("restaurant_id")
          .eq("user_id", caller.id)
          .eq("role", "admin")
          .limit(1)
          .maybeSingle();

        if (adminStaffErr) {
          return jsonResponse({ error: adminStaffErr.message }, 500);
        }

        restId = adminStaffLink?.restaurant_id;
      }
    }

    if (!restId) {
      return jsonResponse({ error: "No restaurant found for this user" }, 400);
    }

    const upsertRoleAndLink = async (userId: string) => {
      const { data: ownerRestaurant, error: ownerRestaurantErr } = await callerClient
        .from("restaurants")
        .select("id")
        .eq("owner_id", userId)
        .maybeSingle();

      if (ownerRestaurantErr) throw ownerRestaurantErr;
      if (ownerRestaurant && ownerRestaurant.id !== restId) {
        throw new Error("This user is already linked to another restaurant");
      }

      const { data: staffLinks, error: staffLinksErr } = await callerClient
        .from("staff_restaurants")
        .select("id, restaurant_id")
        .eq("user_id", userId);

      if (staffLinksErr) throw staffLinksErr;

      const linkedToOtherRestaurant = (staffLinks || []).some(
        (link) => link.restaurant_id !== restId,
      );

      if (linkedToOtherRestaurant) {
        throw new Error("This user is already linked to another restaurant");
      }

      const alreadyLinked = (staffLinks || []).some((link) => link.restaurant_id === restId);

      const { data: existingRoles, error: existingRolesErr } = await callerClient
        .from("user_roles")
        .select("role")
        .eq("user_id", userId);

      if (existingRolesErr) throw existingRolesErr;

      if ((existingRoles || []).some((entry) => entry.role === "super_admin")) {
        throw new Error("Super admin users cannot be added as restaurant staff");
      }

      const currentRole = (existingRoles || []).find((entry) =>
        allowedRoles.includes(entry.role as (typeof allowedRoles)[number]),
      )?.role;

      if (currentRole && currentRole !== desiredRole) {
        const { error: deleteRoleErr } = await callerClient
          .from("user_roles")
          .delete()
          .eq("user_id", userId)
          .in("role", [...allowedRoles]);

        if (deleteRoleErr) throw deleteRoleErr;
      }

      if (!currentRole || currentRole !== desiredRole) {
        const { error: insertRoleErr } = await (callerClient.from("user_roles") as any)
          .upsert(
            { user_id: userId, role: desiredRole, restaurant_id: restId },
            { onConflict: "user_id,role" },
          );

        if (insertRoleErr) throw insertRoleErr;
      }

      const linkPayload = { user_id: userId, restaurant_id: restId, role: desiredRole };
      let { error: linkErr } = await callerClient
        .from("staff_restaurants")
        .upsert(linkPayload, { onConflict: "user_id,restaurant_id" });

      if (linkErr?.message?.toLowerCase().includes("role")) {
        const retry = await callerClient
          .from("staff_restaurants")
          .upsert({ user_id: userId, restaurant_id: restId }, { onConflict: "user_id,restaurant_id" });
        linkErr = retry.error;
      }

      if (linkErr) throw linkErr;

      return {
        already_exists: alreadyLinked && currentRole === desiredRole,
        role_updated: !!currentRole && currentRole !== desiredRole,
        user_id: userId,
      };
    };

    const removeRoleAndLink = async (userId: string) => {
      const { data: currentLinks, error: currentLinksErr } = await callerClient
        .from("staff_restaurants")
        .select("id, restaurant_id")
        .eq("user_id", userId);

      if (currentLinksErr) throw currentLinksErr;

      const linkForRestaurant = (currentLinks || []).find((link) => link.restaurant_id === restId);
      if (!linkForRestaurant) {
        throw new Error("Staff member not found for this restaurant");
      }

      const hasOtherStaffLinks = (currentLinks || []).some((link) => link.restaurant_id !== restId);

      const { data: existingRoles, error: existingRolesErr } = await callerClient
        .from("user_roles")
        .select("role")
        .eq("user_id", userId);

      if (existingRolesErr) throw existingRolesErr;

      const hasSuperAdminRole = (existingRoles || []).some((entry) => entry.role === "super_admin");

      const { data: ownerRestaurant, error: ownerRestaurantErr } = await callerClient
        .from("restaurants")
        .select("id")
        .eq("owner_id", userId)
        .maybeSingle();

      if (ownerRestaurantErr) throw ownerRestaurantErr;

      let rolePreservedReason: "super_admin" | "restaurant_owner" | "other_staff_links" | null = null;
      if (hasSuperAdminRole) {
        rolePreservedReason = "super_admin";
      } else if (ownerRestaurant) {
        rolePreservedReason = "restaurant_owner";
      } else if (hasOtherStaffLinks) {
        rolePreservedReason = "other_staff_links";
      }

      let roleRevoked = false;
      if (!rolePreservedReason) {
        const { error: deleteRoleErr } = await callerClient
          .from("user_roles")
          .delete()
          .eq("user_id", userId)
          .in("role", [...allowedRoles]);

        if (deleteRoleErr) throw deleteRoleErr;
        roleRevoked = true;
      }

      const { error: deleteLinkErr } = await callerClient
        .from("staff_restaurants")
        .delete()
        .eq("user_id", userId)
        .eq("restaurant_id", restId);

      if (deleteLinkErr) throw deleteLinkErr;

      return {
        link_removed: true,
        role_revoked: roleRevoked,
        role_preserved_reason: rolePreservedReason,
        user_id: userId,
      };
    };

    if (requestedAction === "remove") {
      const result = await removeRoleAndLink(user_id as string);
      return jsonResponse({ success: true, ...result }, 200);
    }

    const { data: existingProfile, error: existingProfileErr } = await callerClient
      .from("profiles")
      .select("id")
      .eq("email", normalizedEmail)
      .maybeSingle();

    if (existingProfileErr) {
      return jsonResponse({ error: existingProfileErr.message }, 500);
    }

    if (existingProfile?.id) {
      const result = await upsertRoleAndLink(existingProfile.id);
      return jsonResponse({ success: true, ...result }, 200);
    }

    if (typeof password !== "string" || !password) {
      return jsonResponse({
        error: `"${normalizedEmail}" এই ইমেইলে কোনো অ্যাকাউন্ট নেই। নতুন অ্যাকাউন্ট তৈরি করতে পাসওয়ার্ড দিন।`,
      }, 404);
    }

    if (!validateStaffPassword(password)) {
      return jsonResponse({ error: "Password must be between 8 and 128 characters." }, 400);
    }

    const safeFullName = sanitizeProfileField(full_name, 120) ?? "";

    // Create user using adminClient (needs service_role for admin.createUser)
    const { data: newUser, error: createErr } = await adminClient.auth.admin.createUser({
      email: normalizedEmail,
      password,
      email_confirm: true,
      user_metadata: { full_name: safeFullName },
    });

    if (createErr) {
      return jsonResponse({ error: createErr.message }, 400);
    }

    const result = await upsertRoleAndLink(newUser.user.id);

    return jsonResponse({ success: true, ...result }, 200);
  } catch (err: unknown) {
    return jsonResponse({ error: (err as Error).message }, 500);
  }
});
