// Avisos de pago de Mercado Pago. Mercado Pago no tiene sesión de Supabase: esta función se publica SIN exigencia de
// sesión (verify_jwt = false) y lo único que la protege es la firma x-signature. Por eso, sin clave de firma no procesa nada.
// Además no confía en lo que dice el aviso: consulta el pago en Mercado Pago y verifica cuenta, pedido, cargo y monto.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";
import { decryptSecret } from "../_shared/mp-crypto.ts";

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** Valida x-signature según la documentación de Webhooks de Mercado Pago */
async function firmaValida(req: Request, dataId: string, secret: string): Promise<boolean> {
  const partes = new Map(
    (req.headers.get("x-signature") ?? "").split(",").map((p) => {
      const i = p.indexOf("=");
      return [p.slice(0, i).trim(), p.slice(i + 1).trim()] as [string, string];
    }),
  );
  const ts = partes.get("ts") ?? "";
  const v1 = partes.get("v1") ?? "";
  if (!ts || !/^[0-9a-f]{64}$/i.test(v1)) return false;

  const requestId = req.headers.get("x-request-id");
  const manifest = `id:${dataId.toLowerCase()};${requestId ? `request-id:${requestId};` : ""}ts:${ts};`;
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
  const firma = Uint8Array.from(v1.match(/../g)!, (h) => parseInt(h, 16));
  return crypto.subtle.verify("HMAC", key, firma, new TextEncoder().encode(manifest));
}

type Cuenta = { branch_id: string | null; chain_id: string | null; token_cbu: string | null; token_cbu_test: string | null; oauth_test_mode: boolean | null };
type Hallado = { pago: Record<string, any>; cuenta: Cuenta | null };

/** Busca el pago con cada cuenta conectada y, para los pagos de prueba, con la de la plataforma (cuenta = null). */
async function buscarPago(cuentas: Cuenta[], paymentId: string): Promise<{ hallado: Hallado | null; reintentar: boolean }> {
  let reintentar = false;
  const consultar = async (token: string) => {
    const res = await fetch(`https://api.mercadopago.com/v1/payments/${paymentId}`, { headers: { Authorization: `Bearer ${token}` } });
    if (res.ok) return await res.json();
    if (res.status === 429 || res.status >= 500) reintentar = true;
    return null;
  };
  for (const cuenta of cuentas) {
    try {
      const token = await decryptSecret((cuenta.oauth_test_mode ? cuenta.token_cbu_test : null) ?? cuenta.token_cbu);
      const pago = token ? await consultar(token) : null;
      if (pago) return { hallado: { pago, cuenta }, reintentar: false };
    } catch (err) {
      // Una cuenta con problemas no debe impedir los avisos de las demás
      reintentar = true;
      console.error("[mercadopago-webhook] No se pudo consultar una cuenta:", err);
    }
  }
  const plataforma = Deno.env.get("MERCADOPAGO_PLATFORM_TEST_ACCESS_TOKEN")?.trim();
  if (plataforma) {
    const pago = await consultar(plataforma).catch(() => { reintentar = true; return null; });
    if (pago) return { hallado: { pago, cuenta: null }, reintentar: false };
  }
  return { hallado: null, reintentar };
}

Deno.serve(async (req: Request) => {
  if (req.method !== "POST") return json({ error: "Método no permitido" }, 405);

  try {
    const secret = Deno.env.get("MERCADOPAGO_WEBHOOK_SECRET")?.trim();
    if (!secret) {
      console.error("[mercadopago-webhook] MERCADOPAGO_WEBHOOK_SECRET no configurado");
      return json({ error: "Webhook no configurado" }, 500);
    }

    // Solo se usa el id de la dirección, que es el que está firmado; el del cuerpo no lo está
    const url = new URL(req.url);
    const paymentId = url.searchParams.get("data.id") ?? "";
    if (!paymentId || !(await firmaValida(req, paymentId, secret))) {
      console.warn("[mercadopago-webhook] Firma inválida");
      return json({ error: "Invalid signature" }, 401);
    }

    const body = await req.json().catch(() => ({}));
    const topic = String(body?.type ?? url.searchParams.get("type") ?? "payment");
    if (topic !== "payment" || !/^\d+$/.test(paymentId)) return json({ ok: true, skipped: topic });

    const supabase = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    const { data: cuentas, error: cuentasError } = await supabase
      .from("payment_configs")
      .select("branch_id, chain_id, token_cbu, token_cbu_test, oauth_test_mode")
      .eq("provider", "mercadopago")
      .eq("is_active", true)
      .not("token_cbu", "is", null);
    if (cuentasError) throw cuentasError;

    const { hallado, reintentar } = await buscarPago((cuentas ?? []) as Cuenta[], paymentId);
    if (!hallado) {
      console.error("[mercadopago-webhook] Pago no encontrado en ninguna cuenta:", paymentId);
      // Con un error que no es 200, Mercado Pago vuelve a avisar más tarde
      return reintentar ? json({ error: "Reintentar" }, 503) : json({ ok: true, skipped: "not found" });
    }

    const { pago, cuenta } = hallado;
    if (pago.status !== "approved") return json({ ok: true, status: pago.status });

    const [orderId, guestId, chargeRef] = String(pago.external_reference ?? "").split("|");
    const chargeId = chargeRef || (typeof pago.metadata?.charge_id === "string" ? pago.metadata.charge_id : "");
    if (!UUID.test(orderId ?? "") || !UUID.test(guestId ?? "") || (chargeId && !UUID.test(chargeId))) {
      console.warn("[mercadopago-webhook] external_reference inválida, pago", paymentId);
      return json({ ok: true, skipped: "bad external_reference" });
    }

    const { data: order, error: orderError } = await supabase
      .from("orders").select("branch_id, branches(chain_id)").eq("id", orderId).maybeSingle();
    if (orderError) throw orderError;
    if (!order?.branch_id) return json({ ok: true, skipped: "unknown order" });
    const local: any = Array.isArray(order.branches) ? order.branches[0] : order.branches;

    // El pago tiene que haber entrado en una cuenta de ese local o de su restaurante
    const cuentaPropia = !!cuenta &&
      (cuenta.branch_id === order.branch_id || (!!cuenta.chain_id && cuenta.chain_id === local?.chain_id));
    if (cuenta && !cuentaPropia) {
      console.error("[mercadopago-webhook] El pago entró en una cuenta ajena al pedido:", { paymentId, orderId });
      return json({ ok: true, skipped: "account mismatch" });
    }
    // Un pago de prueba nunca salda un pedido de un local que cobra de verdad
    if (!cuenta || pago.live_mode === false) {
      const { data: activa, error: activaError } = await supabase
        .rpc("branch_mp_config", { p_branch: order.branch_id }).select("oauth_test_mode").maybeSingle();
      if (activaError) throw activaError;
      if ((activa as any)?.oauth_test_mode !== true) {
        console.error("[mercadopago-webhook] Pago de prueba en un local en producción:", { paymentId, orderId });
        return json({ ok: true, skipped: "test payment" });
      }
    }

    // Lo que se debía: el cargo de la división o, en pedidos sin cargos, el monto del comensal
    const { data: guest, error: guestError } = await supabase
      .from("order_guests").select("id, individual_amount").eq("id", guestId).eq("order_id", orderId).maybeSingle();
    if (guestError) throw guestError;
    let debido: number | null = guest?.individual_amount == null ? null : Number(guest.individual_amount);
    let destinoValido = !!guest;
    if (chargeId) {
      const { data: charge, error: chargeError } = await supabase
        .from("order_guest_charges").select("id, amount").eq("id", chargeId).eq("order_id", orderId).eq("guest_id", guestId).maybeSingle();
      if (chargeError) throw chargeError;
      destinoValido = destinoValido && !!charge;
      debido = charge ? Number(charge.amount) : null;
    }
    if (!destinoValido) {
      console.error("[mercadopago-webhook] El comensal o el cargo no son de ese pedido:", { paymentId, orderId });
      return json({ ok: true, skipped: "unknown charge" });
    }

    // El monto lo envía el teléfono del comensal: solo se da por saldado si alcanza
    const amount = Number(pago.transaction_amount ?? 0);
    const alcanza = debido !== null && Math.round(amount * 100) >= Math.round(debido * 100);

    const buscarRegistro = () =>
      supabase.from("payments").select("id").eq("mp_transaction_id", paymentId).limit(1).maybeSingle();
    let { data: registro, error: registroError } = await buscarRegistro();
    if (registroError) throw registroError;

    if (!registro) {
      const { data: nuevo, error } = await supabase.from("payments").insert({
        order_id: orderId,
        guest_id: guestId,
        charge_id: chargeId || null,
        amount,
        payment_method: "mercadopago",
        mp_transaction_id: paymentId,
        status: alcanza ? "approved" : "insufficient",
      }).select("id").single();
      if (error?.code === "23505") {
        // Otro aviso simultáneo ya lo registró, o esa división ya estaba pagada con otro pago
        registro = (await buscarRegistro()).data;
        if (!registro) {
          console.error("[mercadopago-webhook] PAGO DUPLICADO: la división ya estaba pagada, corresponde devolver", { paymentId, orderId, chargeId, amount });
          return json({ ok: true, skipped: "already paid" });
        }
      } else if (error) {
        throw error;
      } else {
        registro = nuevo;
      }
    }

    if (!alcanza) {
      console.error("[mercadopago-webhook] Monto insuficiente, no se marca como pagado:", { paymentId, orderId, chargeId, amount, debido });
      return json({ ok: true, status: "insufficient" });
    }

    const { error: marcaError } = chargeId
      ? await supabase.from("order_guest_charges")
        .update({ status: "paid", payment_method: "mercadopago", payment_id: registro!.id, paid_at: new Date().toISOString() })
        .eq("id", chargeId).neq("status", "paid")
      : await supabase.from("order_guests")
        .update({ paid: true, payment_method: "mercadopago", payment_id: registro!.id })
        .eq("id", guestId);
    if (marcaError) throw marcaError;

    console.log("[mercadopago-webhook] Pago aprobado:", { orderId, guestId, chargeId, paymentId, amount });
    return json({ ok: true, status: "approved" });
  } catch (err) {
    console.error("[mercadopago-webhook] Error:", err);
    return json({ error: "Error interno" }, 500);
  }
});
