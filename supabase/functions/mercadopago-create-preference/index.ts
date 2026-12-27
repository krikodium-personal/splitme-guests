import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";
import {
  corsHeaders,
  pickCheckoutPaymentUrl,
  resolveSellerAccessToken,
} from "../_shared/mp-oauth.ts";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: corsHeaders });
  }

  try {
    if (req.method !== "POST") {
      return new Response(JSON.stringify({ error: "Método no permitido" }), {
        status: 405,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const body = await req.json().catch(() => ({}));
    const restaurantId = typeof body.branch_id === "string" ? body.branch_id.trim() : "";
    const preferences = body.preferences;

    if (!restaurantId || !preferences || typeof preferences !== "object") {
      return new Response(JSON.stringify({ error: "branch_id y preferences son requeridos" }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const supabaseAdmin = createClient(supabaseUrl, serviceRoleKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    // Límite por plan: si el plan del restaurante no incluye pagos en la mesa, no se cobra desde la app de comensal.
    const { data: planFeatures } = await supabaseAdmin.rpc("branch_plan_features", { p_branch: restaurantId });
    if (planFeatures?.payments === false) {
      return new Response(JSON.stringify({ error: "plan_sin_pagos", message: "Este restaurante no tiene habilitado el pago desde la mesa. Pide la cuenta al mesero." }), { status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" } });
    }

    const { data: config, error: configError } = await supabaseAdmin
      // La cuenta del local o la del restaurante, según lo que eligió en Configuración
      .rpc("branch_mp_config", { p_branch: restaurantId })
      .maybeSingle();

    if (configError) throw configError;
    if (!config) {
      return new Response(JSON.stringify({ error: "Mercado Pago no configurado para este restaurante" }), {
        status: 404,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const { accessToken, checkoutEnv, tokenSource } = await resolveSellerAccessToken(
      config,
      supabaseAdmin,
    );
    const redirectToSandbox = checkoutEnv === "sandbox";
    const effectiveTestMode = redirectToSandbox;

    const sandboxPaymentMethods =
      typeof preferences === "object" && preferences !== null && preferences.payment_methods
        ? { ...preferences.payment_methods }
        : { excluded_payment_types: [{ id: "ticket" }] };
    const excludedTypes = Array.isArray(sandboxPaymentMethods.excluded_payment_types)
      ? [...sandboxPaymentMethods.excluded_payment_types]
      : [{ id: "ticket" }];
    if (!excludedTypes.some((t: { id?: string }) => t?.id === "account_money")) {
      excludedTypes.push({ id: "account_money" });
    }
    sandboxPaymentMethods.excluded_payment_types = excludedTypes;

    const sandboxBuyerEmail = Deno.env.get("MERCADOPAGO_SANDBOX_BUYER_EMAIL")?.trim();
    const preferenceBody =
      effectiveTestMode && typeof preferences === "object" && preferences !== null
        ? {
            ...preferences,
            binary_mode: true,
            payment_methods: sandboxPaymentMethods,
            ...(sandboxBuyerEmail
              ? {
                  payer: {
                    ...(typeof preferences.payer === "object" && preferences.payer !== null
                      ? preferences.payer
                      : {}),
                    email: sandboxBuyerEmail,
                  },
                }
              : {}),
          }
        : preferences;

    const response = await fetch("https://api.mercadopago.com/checkout/preferences", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(preferenceBody),
    });

    const pref = await response.json().catch(() => ({}));
    if (!response.ok) {
      console.error("[mercadopago-create-preference] MP error:", pref);
      return new Response(
        JSON.stringify({
          error: pref?.message || response.statusText || "Error al crear preferencia",
          checkoutEnv,
          tokenSource,
        }),
        {
          status: response.status,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        },
      );
    }

    const paymentUrl = pickCheckoutPaymentUrl(pref, redirectToSandbox);

    let checkoutHost = "";
    try {
      checkoutHost = paymentUrl ? new URL(paymentUrl).hostname : "";
    } catch {
      checkoutHost = "";
    }

    console.log("[mercadopago-create-preference]", {
      restaurantId,
      preferenceId: pref.id,
      checkoutEnv,
      tokenSource,
      redirectToSandbox,
      effectiveTestMode,
      checkoutHost,
      init_point: pref.init_point,
      sandbox_init_point: pref.sandbox_init_point,
    });

    return new Response(
      JSON.stringify({
        preference_id: pref.id,
        payment_url: paymentUrl,
        checkout_host: checkoutHost,
        checkout_env: checkoutEnv,
        token_source: tokenSource,
        oauth_test_mode: effectiveTestMode,
        redirect_to_sandbox: redirectToSandbox,
        test_seller_auto_sandbox: tokenSource.includes("test_seller"),
        init_point: pref.init_point,
        sandbox_init_point: pref.sandbox_init_point,
        test_payment_hint: redirectToSandbox
          ? "Sandbox: no uses «Como usuario» con tu cuenta real. Incógnito, cerrá sesión MP, pagá como invitado (APRO) o iniciá sesión con el comprador test de Developers."
          : undefined,
      }),
      {
        status: 200,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      },
    );
  } catch (err) {
    console.error("[mercadopago-create-preference] Error:", err);
    return new Response(
      JSON.stringify({ error: err instanceof Error ? err.message : "Error interno" }),
      {
        status: 500,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      },
    );
  }
});
