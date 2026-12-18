import { NextResponse } from "next/server";
import { createPublicClient } from "@/lib/supabase/public";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface OrderLineInput {
  productName: string;
  quantity: number;
  unitPrice: number;
  /** El envío de esta línea se cotiza aparte (relojes de alta gama). */
  bajoConsulta?: boolean;
}

/**
 * Guarda cada pedido que arma el cotizador, se llegue o no a mandar el
 * WhatsApp del otro lado — así queda un registro real en /admin en vez de
 * depender de que el cliente efectivamente apriete "enviar" en su WhatsApp.
 * El aviso a Telegram es best-effort: si falla, el pedido ya quedó guardado
 * igual y sigue siendo visible en el panel.
 */
export async function POST(request: Request) {
  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "Petición inválida." }, { status: 400 });
  }

  const customerName = typeof body.customerName === "string" ? body.customerName.trim() : "";
  const customerWhatsapp =
    typeof body.customerWhatsapp === "string" ? body.customerWhatsapp.trim() : "";

  if (!customerName || !customerWhatsapp) {
    return NextResponse.json({ error: "Faltan tus datos de contacto." }, { status: 400 });
  }

  const lines: OrderLineInput[] = Array.isArray(body.lines)
    ? (body.lines as OrderLineInput[]).filter(
        (line) => line && typeof line === "object" && typeof line.quantity === "number"
      )
    : [];

  const clientType = typeof body.clientType === "string" ? body.clientType : "card";
  const totalWeightKg = Number(body.totalWeightKg) || 0;
  const shippingCost = Number(body.shippingCost) || 0;
  const flatRateCost = Number(body.flatRateCost) || 0;
  const commissionCost = Number(body.commissionCost) || 0;
  const total = Number(body.total) || 0;
  const orderCode = `TY-${Math.floor(10000 + Math.random() * 90000)}`;

  const supabase = createPublicClient();
  const { error } = await supabase.from("orders").insert({
    customer_name: customerName,
    customer_whatsapp: customerWhatsapp,
    client_type: clientType,
    lines,
    total_weight_kg: totalWeightKg,
    shipping_cost: shippingCost,
    flat_rate_cost: flatRateCost,
    commission_cost: commissionCost,
    total,
    order_code: orderCode,
  });

  if (error) {
    console.error("[registrar-pedido] insert error:", error);
    return NextResponse.json({ error: "No pudimos guardar el pedido." }, { status: 500 });
  }

  // El await no es opcional: en serverless, una promesa sin esperar se congela
  // cuando la función devuelve la respuesta, y la notificación nunca sale.
  await notifyTelegram({
    customerName,
    customerWhatsapp,
    lines,
    totalWeightKg,
    flatRateCost,
    total,
    orderCode,
  }).catch((err) => {
    console.error("[registrar-pedido] telegram error:", err);
  });

  return NextResponse.json({ ok: true, orderCode });
}

async function notifyTelegram(order: {
  customerName: string;
  customerWhatsapp: string;
  lines: OrderLineInput[];
  totalWeightKg: number;
  flatRateCost: number;
  total: number;
  orderCode: string;
}): Promise<void> {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const chatId = process.env.TELEGRAM_CHAT_ID;
  console.log("[registrar-pedido] telegram env:", { hasToken: Boolean(token), hasChatId: Boolean(chatId) });
  if (!token || !chatId) return;

  const productLines = order.lines
    .filter((line) => line.productName?.trim())
    .map(
      (line) =>
        `• ${line.productName} (x${line.quantity})${line.bajoConsulta === true ? " — envío bajo consulta" : ""}`
    )
    .join("\n");

  const text = [
    "🆕 Nuevo pedido en Tráelo Ya",
    `Código: ${order.orderCode}`,
    "",
    `Cliente: ${order.customerName}`,
    `WhatsApp: ${order.customerWhatsapp}`,
    productLines ? `\nProductos:\n${productLines}` : "",
    `\nPeso total: ${order.totalWeightKg} kg`,
    order.flatRateCost > 0 ? `Tarifas fijas: US$ ${order.flatRateCost.toFixed(2)}` : "",
    `Total estimado: US$ ${order.total.toFixed(2)}`,
  ]
    .filter((line) => line !== "")
    .join("\n");

  const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ chat_id: chatId, text }),
  });

  // Telegram a veces devuelve HTTP 200 con {"ok": false, ...} en el body en
  // vez de un status de error — chequear solo res.ok no alcanza. Logueamos
  // la respuesta completa (sin el token) para diagnosticar de una.
  const payload = await res.text();
  console.log("[registrar-pedido] telegram respuesta:", res.status, payload);
}
