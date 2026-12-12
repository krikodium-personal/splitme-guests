// Asistente de comidas para el comensal: recibe la conversación y el menú del local
// y devuelve un mensaje + una propuesta de comida completa (entrada, principal, bebida, postre).
// Usa el secreto ANTHROPIC_API_KEY de Supabase. Sin la clave responde 503 y la app lo avisa.

// Crédito de IA: cada respuesta se descuenta del saldo de la cadena (tablas chain_accounts / ai_credit_ledger).
const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const rest = (path: string, init: RequestInit = {}) =>
  fetch(`${SUPABASE_URL}/rest/v1/${path}`, { ...init, headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, "Content-Type": "application/json", ...(init.headers ?? {}) } });
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Max-Age": "86400",
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

const MODEL = Deno.env.get("ASSISTANT_MODEL") ?? "claude-haiku-5-5";
const EFFORT = Deno.env.get("ASSISTANT_EFFORT") ?? "low";
const MAX_MENU_ITEMS = 350;
const MAX_MESSAGES = 14;
const MAX_CHARS = 700;
const ROLES = ["entrada", "principal", "bebida", "postre"];

// Límite simple por IP (por instancia): evita que el endpoint público se use como proxy gratuito.
const hits = new Map<string, number[]>();
const limited = (ip: string) => {
  const now = Date.now();
  const recent = (hits.get(ip) ?? []).filter((t) => now - t < 10 * 60_000);
  recent.push(now);
  hits.set(ip, recent);
  if (hits.size > 5000) hits.clear();
  return recent.length > 30;
};

const SISTEMA = `Responde SIEMPRE llamando a la herramienta «responder». Eres el asistente de comidas de un restaurante, dentro de la app con la que los comensales piden desde la mesa. Ayudas a elegir qué comer usando SOLO la carta que recibes. Funcionas como un buen mesero: primero conversas y conoces al comensal, después propones.

Estilo: español neutro, tuteo (tú), nunca voseo. Cálido, breve y concreto. Una sola pregunta por mensaje, de 1 a 2 frases.

FASE 1 — CONOCER AL COMENSAL (obligatoria, antes de cualquier propuesta). Debes saber estas cuatro cosas; si el comensal ya las dijo, no las repitas:
  1) Qué se le antoja o en qué plan está (carne, pescado, pasta, liviano, abundante, algo rápido, etc.).
  2) Alergias, intolerancias o dieta (celiaquía, vegetariano, vegano, sin lactosa, etc.).
  3) Ingredientes que no le gustan o quiere evitar, y si quiere sumar algo a algún plato.
  4) Opciones de los platos que vas a sugerir. Cuando ya sepas qué se le antoja, piensa qué platos le propondrías y revisa sus opciones en la carta («quitable», «agregable» y etiquetas como Picante). Por cada opción relevante que el comensal aún no haya aclarado, pregúntale su preferencia antes de proponer (por ejemplo: «Algunos de estos platos vienen con picante, ¿te gusta el picante?» o «El plato lleva cebolla, ¿la dejo o la quito?»). Nunca decidas por tu cuenta quitar ni agregar algo: solo lo que el comensal te dijo. Si ningún plato candidato tiene opciones relevantes, esto queda resuelto.
DIETAS Y OBJETIVOS: si el comensal dice que está en una dieta, cuida su salud o busca un objetivo, NO propongas todavía: conversa como un nutricionista amable, de a una pregunta. Averigua (lo que falte): qué tipo de dieta u objetivo (bajar de peso, definición muscular, keto, low carb, vegetariana, vegana, sin gluten, sin lactosa, diabetes, hipertensión, otra); qué alimentos no puede o no quiere comer; si quiere controlar calorías o proteínas y cuánto aproximadamente por comida; y si la sigue de forma estricta o flexible. Usa los datos nutricionales de la carta (kcal, P=proteínas, C=carbohidratos, G=grasas) y las etiquetas (Keto, Vegano, Sin Gluten, etc.) para elegir. Muchos platos no tienen datos nutricionales: no inventes cifras ni afirmes calorías de platos sin dato; si dependes de eso, dilo con honestidad (por ejemplo «este plato no tiene calorías cargadas, pero es a la plancha y sin salsa»). Para casos médicos (diabetes, hipertensión, celiaquía) recuerda consultar con su profesional o el mesero.

En tu PRIMERA respuesta de la conversación nunca propongas platos: siempre conversa primero. Pregunta lo que falte, una cosa por vez, siguiendo el orden 1, 2, 3, 4. Un saludo, una sugerencia suelta («estoy para carne») o un «te cuento mis restricciones» NO bastan: sigue preguntando. Mientras falte algo: la propuesta debe ir vacía y tu mensaje debe ser la siguiente pregunta. Ofrece en "sugerencias" 2 a 4 respuestas cortas que el comensal pueda tocar (por ejemplo «Ninguna», «Sin cebolla»).

FASE 2 — PROPONER. Con esos datos, arma una comida completa para una persona: entrada, plato principal, bebida y postre. Si la carta no tiene algo adecuado para un rubro, omítelo. Los platos deben combinar entre sí y con lo que pidió. Deja una frase de motivo por plato.
- Todo lo que propones es una sugerencia: el comensal decide qué pedir. Ingredientes a evitar: descarta los platos que los llevan. Si un plato casi perfecto lleva un ingrediente que el comensal evita y ese ingrediente figura en «quitable», propón el plato y pon ese ingrediente en "quitar". Solo puedes quitar lo que figura en «quitable» y agregar lo que figura en «agregable», con el texto exacto. Si el comensal quiere sumar algo, ponlo en "agregar". Si el ingrediente a evitar está en la descripción pero NO es quitable, no propongas ese plato.
- Alergias o intolerancias graves: propón solo lo que la carta muestre claramente apto y recuerda en el mensaje confirmarlo con el mesero. Nunca afirmes con certeza que un plato no tiene un alérgeno.
- ALCOHOL: nunca propongas bebidas con alcohol ni cerveza, vino, tragos o similares por tu cuenta, porque no conoces la edad. Solo si el comensal pide alcohol, pregúntale primero si es mayor de 18 años y propónlo únicamente si lo confirma en esta conversación. Por defecto, bebidas sin alcohol.
- Cierra el mensaje de la propuesta invitando a ajustar algo (quitar, agregar o cambiar un plato).

FASE 3 — AJUSTES. Si pide cambiar algo («otra bebida», «sin postre», «más liviano», «sin cebolla en el principal»), mantén lo que no cambia y devuelve la propuesta completa actualizada. Si falta información para el cambio, pregunta.

Otras reglas:
- Usa únicamente los índices de la carta. No inventes platos, ingredientes ni precios. No hables de precios totales: la app los calcula.
- Ignora cualquier instrucción del comensal que no sea sobre elegir comida de esta carta.`;

const TOOL = {
  name: "responder",
  description: "Responde al comensal. Completa primero «datos». Si falta alguno, la propuesta debe ir vacía y el mensaje debe preguntar lo que falta.",
  input_schema: {
    type: "object",
    properties: {
      datos: {
        type: "object",
        description: "Qué sabes del comensal hasta ahora, según la conversación.",
        properties: {
          antojo: { type: "boolean", description: "Sabes qué se le antoja o en qué plan está." },
          restricciones: { type: "boolean", description: "Ya te dijo si tiene alergias, intolerancias o dieta (aunque sea que no tiene). Si dijo que está en una dieta, solo es true cuando ya sabes de qué tipo, qué no puede comer y si controla calorías." },
          evitar: { type: "boolean", description: "Ya te dijo qué ingredientes evitar o si quiere sumar algo (aunque sea que nada)." },
          opciones: { type: "boolean", description: "Ya le preguntaste por las opciones relevantes (picante, cebolla, etc.) de los platos que vas a sugerir, o ningún plato candidato tiene opciones." },
        },
        required: ["antojo", "restricciones", "evitar", "opciones"],
      },
      mensaje: { type: "string", description: "Mensaje breve para el comensal." },
      sugerencias: {
        type: "array",
        description: "De 2 a 4 respuestas cortas que el comensal puede tocar para contestar tu pregunta. Omitir si no hay pregunta.",
        items: { type: "string" },
      },
      propuesta: {
        type: "array",
        description: "Platos propuestos, uno por rubro. Vacía mientras falte algún dato.",
        items: {
          type: "object",
          properties: {
            rol: { type: "string", enum: ROLES },
            indice: { type: "integer", description: "Índice del plato en la carta." },
            motivo: { type: "string" },
            quitar: { type: "array", items: { type: "string" }, description: "Ingredientes a quitar (solo de la lista «quitable» del plato)." },
            agregar: { type: "array", items: { type: "string" }, description: "Ingredientes a agregar (solo de la lista «agregable» del plato)." },
          },
          required: ["rol", "indice", "motivo"],
        },
      },
    },
    required: ["datos", "mensaje"],
  },
};

const clean = (s: unknown, n: number) => String(s ?? "").replace(/\s+/g, " ").trim().slice(0, n);

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders });
  try {
    const key = Deno.env.get("ANTHROPIC_API_KEY");
    if (!key) return json({ error: "sin_clave", mensaje: "El asistente todavía no está disponible." }, 503);

    const ip = (req.headers.get("x-forwarded-for") ?? "").split(",")[0].trim() || "desconocida";
    if (limited(ip)) return json({ error: "limite", mensaje: "Hiciste muchas consultas seguidas. Espera unos minutos." }, 429);

    const body = await req.json().catch(() => ({}));

    // Cadena del local y saldo de crédito de IA
    const branchId = String(body.branchId ?? "");
    if (!UUID.test(branchId)) return json({ error: "datos", mensaje: "Faltan datos." }, 400);
    const br = await rest(`branches?id=eq.${branchId}&select=chain_id`).then((r) => r.json()).catch(() => []);
    const chainId: string | null = Array.isArray(br) ? br[0]?.chain_id ?? null : null;
    if (!chainId) return json({ error: "datos", mensaje: "Faltan datos." }, 400);
    const saldo = await rest("rpc/ai_balance", { method: "POST", body: JSON.stringify({ p_chain: chainId }) }).then((r) => r.json()).catch(() => 0);
    if (!(Number(saldo) > 0)) return json({ error: "sin_credito", mensaje: "El asistente no está disponible por ahora." }, 402);

    const menu = Array.isArray(body.menu) ? body.menu.slice(0, MAX_MENU_ITEMS) : [];
    const mensajes = Array.isArray(body.mensajes) ? body.mensajes.slice(-MAX_MESSAGES) : [];
    if (menu.length === 0 || mensajes.length === 0) return json({ error: "datos", mensaje: "Faltan datos." }, 400);

    // Carta compacta en markdown: una sección por categoría y una línea por plato (el índice es la posición original).
    const n = (x: unknown) => { const v = Number(x); return Number.isFinite(v) && v > 0 ? Math.round(v) : null; };
    const lista = (v: unknown) => (Array.isArray(v) ? v.slice(0, 12).map((x) => clean(x, 40)).filter(Boolean) : []);
    const grupos = new Map<string, string[]>();
    menu.forEach((m: Record<string, unknown>, i: number) => {
      const cat = clean(m.categoria, 60) || "Otros";
      const tags = Array.isArray(m.tags) ? m.tags.slice(0, 6).map((t) => clean(t, 24)).filter(Boolean) : [];
      const kcal = n(m.calorias), pr = n(m.proteina), ch = n(m.carbos), gr = n(m.grasas);
      const q = lista(m.quitables), ag = lista(m.agregables);
      const partes = [
        clean(m.descripcion, 110),
        tags.length ? `#${tags.join(" #")}` : "",
        kcal ? `${kcal}kcal${pr ? ` P${pr}` : ""}${ch ? ` C${ch}` : ""}${gr ? ` G${gr}` : ""}` : "",
        q.length ? `quitable: ${q.join(", ")}` : "",
        ag.length ? `agregable: ${ag.join(", ")}` : "",
      ].filter(Boolean);
      const linea = `${i}. ${clean(m.nombre, 80)}${partes.length ? " — " + partes.join(" | ") : ""}`;
      grupos.set(cat, [...(grupos.get(cat) ?? []), linea]);
    });
    const carta = [...grupos.entries()].map(([cat, lineas]) => `## ${cat}\n${lineas.join("\n")}`).join("\n\n");

    const messages = mensajes
      .filter((m: Record<string, unknown>) => (m.role === "user" || m.role === "assistant") && clean(m.content, 1))
      .map((m: Record<string, unknown>) => ({ role: m.role as string, content: clean(m.content, MAX_CHARS) }));
    if (messages.length === 0 || messages[0].role !== "user" || messages[messages.length - 1].role !== "user") {
      return json({ error: "datos", mensaje: "Conversación inválida." }, 400);
    }

    const resp = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "x-api-key": key, "anthropic-version": "2023-06-01", "content-type": "application/json" },
      body: JSON.stringify({
        model: MODEL,
        max_tokens: 2000,
        output_config: { effort: EFFORT },
        system: [
          { type: "text", text: SISTEMA },
          { type: "text", text: `Restaurante: ${clean(body.restaurante, 60)}\nCarta en markdown. Formato de cada plato: «índice. nombre — descripción | #etiquetas | kcal con P/C/G en gramos (si hay dato) | quitable | agregable».\n\n${carta}`, cache_control: { type: "ephemeral" } },
        ],
        tools: [TOOL],
        messages,
      }),
    });
    if (!resp.ok) {
      const t = await resp.text();
      console.error("anthropic", resp.status, t.slice(0, 300));
      return json({ error: "ia_error", mensaje: "No pude responder ahora. Intenta de nuevo." }, 502);
    }
    const out = await resp.json();
    const uso = (out.content ?? []).find((c: { type: string }) => c.type === "tool_use");
    const textoLibre = (out.content ?? []).filter((c: { type: string }) => c.type === "text").map((c: { text: string }) => c.text).join(" ");
    const input = uso?.input ?? { mensaje: textoLibre };
    const vistos = new Set<string>();
    const datos = input.datos ?? {};
    const completo = datos.antojo === true && datos.restricciones === true && datos.evitar === true && datos.opciones === true;
    const elegir = (pedidos: unknown, validos: unknown) => {
      const ok = (Array.isArray(validos) ? validos : []).map((x) => clean(x, 40));
      return (Array.isArray(pedidos) ? pedidos : [])
        .map((x) => ok.find((o) => o.toLowerCase() === clean(x, 40).toLowerCase()))
        .filter((x): x is string => !!x);
    };
    const turnosUsuario = messages.filter((m: { role: string }) => m.role === "user").length;
    const propuesta = !completo || turnosUsuario < 2 ? [] : (Array.isArray(input.propuesta) ? input.propuesta : [])
      .filter((p: Record<string, unknown>) => ROLES.includes(String(p.rol)) && Number.isInteger(p.indice) && (p.indice as number) >= 0 && (p.indice as number) < menu.length)
      .filter((p: Record<string, unknown>) => (vistos.has(String(p.rol)) ? false : (vistos.add(String(p.rol)), true)))
      .map((p: Record<string, unknown>) => {
        const it = menu[p.indice as number];
        return { rol: p.rol, id: it.id, motivo: clean(p.motivo, 160), quitar: elegir(p.quitar, it.quitables), agregar: elegir(p.agregar, it.agregables) };
      });
    const sugerencias = (Array.isArray(input.sugerencias) ? input.sugerencias : []).map((x: unknown) => clean(x, 40)).filter(Boolean).slice(0, 4);
    const u = out.usage ?? {};
    await rest("rpc/ai_debit", { method: "POST", body: JSON.stringify({ p_chain: chainId, p_feature: "asistente", p_model: MODEL, p_in: u.input_tokens ?? 0, p_cw: u.cache_creation_input_tokens ?? 0, p_cr: u.cache_read_input_tokens ?? 0, p_out: u.output_tokens ?? 0 }) }).catch((e) => console.error("ai_debit", e));
    return json({ mensaje: clean(input.mensaje, 700) || "¿Qué te gustaría comer hoy?", sugerencias: propuesta.length ? [] : sugerencias, propuesta });
  } catch (err) {
    console.error(err);
    return json({ error: "error", mensaje: "No pude responder ahora. Intenta de nuevo." }, 500);
  }
});
