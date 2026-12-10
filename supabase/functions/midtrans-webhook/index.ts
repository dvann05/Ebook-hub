import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

async function sha512Hex(input: string): Promise<string> {
  const data = new TextEncoder().encode(input);
  const hashBuffer = await crypto.subtle.digest("SHA-512", data);
  return Array.from(new Uint8Array(hashBuffer))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

Deno.serve(async (req: Request) => {
  if (req.method !== "POST") {
    return new Response("Method Not Allowed", { status: 405 });
  }

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
    const supabaseServiceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
    const midtransServerKey = Deno.env.get("MIDTRANS_SERVER_KEY") ?? "";

    if (!midtransServerKey) {
      return new Response(JSON.stringify({ error: "MIDTRANS_SERVER_KEY belum diatur." }), {
        status: 500,
        headers: { "Content-Type": "application/json" },
      });
    }

    const payload = await req.json();
    const orderId = String(payload.order_id || "");
    const statusCode = String(payload.status_code || "");
    const grossAmount = String(payload.gross_amount || "");
    const signatureKey = String(payload.signature_key || "");
    const transactionStatus = String(payload.transaction_status || "");
    const fraudStatus = String(payload.fraud_status || "");

    if (!orderId || !statusCode || !grossAmount || !signatureKey) {
      return new Response(JSON.stringify({ error: "Payload notifikasi tidak lengkap." }), {
        status: 400,
        headers: { "Content-Type": "application/json" },
      });
    }

    const expectedSig = await sha512Hex(`${orderId}${statusCode}${grossAmount}${midtransServerKey}`);
    if (!timingSafeEqual(expectedSig.toLowerCase(), signatureKey.toLowerCase())) {
      return new Response(JSON.stringify({ error: "Invalid signature" }), {
        status: 403,
        headers: { "Content-Type": "application/json" },
      });
    }

    let newStatus: "pending" | "paid" | "expired" | "failed" = "pending";
    if (transactionStatus === "capture") {
      newStatus = fraudStatus === "challenge" ? "pending" : "paid";
    } else if (transactionStatus === "settlement") {
      newStatus = "paid";
    } else if (transactionStatus === "pending") {
      newStatus = "pending";
    } else if (transactionStatus === "expire") {
      newStatus = "expired";
    } else if (
      transactionStatus === "deny" ||
      transactionStatus === "cancel" ||
      transactionStatus === "failure"
    ) {
      newStatus = "failed";
    }

    const adminClient = createClient(supabaseUrl, supabaseServiceKey);

    const { data: order, error: fetchErr } = await adminClient
      .from("orders")
      .select("id, status, total, items, coupon_code")
      .eq("id", orderId)
      .maybeSingle();

    if (fetchErr || !order) {
      return new Response(JSON.stringify({ ok: true, note: "Order tidak ditemukan" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }

    if (newStatus === "paid" && Math.round(Number(grossAmount)) !== Math.round(Number(order.total || 0))) {
      return new Response(JSON.stringify({ error: "Nominal pembayaran tidak sesuai dengan total pesanan." }), {
        status: 400,
        headers: { "Content-Type": "application/json" },
      });
    }

    if (order.status === "paid") {
      return new Response(JSON.stringify({ ok: true, status: "paid", idempotent: true }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }

    const updateFields: Record<string, unknown> = {
      status: newStatus,
    };
    if (newStatus === "paid") {
      updateFields.paid_at = new Date().toISOString();
    }

    const { error: updateErr } = await adminClient
      .from("orders")
      .update(updateFields)
      .eq("id", orderId);

    if (updateErr) {
      throw new Error(updateErr.message);
    }

    if (newStatus === "paid") {
      const items = Array.isArray(order.items) ? order.items : [];
      for (const item of items) {
        if (!item?.id) continue;
        const { data: prod } = await adminClient
          .from("products")
          .select("sales")
          .eq("id", item.id)
          .maybeSingle();
        if (prod) {
          await adminClient
            .from("products")
            .update({ sales: Number(prod.sales || 0) + 1 })
            .eq("id", item.id);
        }
      }

      if (order.coupon_code) {
        const { data: coupon } = await adminClient
          .from("coupons")
          .select("used_count")
          .eq("code", order.coupon_code)
          .maybeSingle();
        if (coupon) {
          await adminClient
            .from("coupons")
            .update({ used_count: Number(coupon.used_count || 0) + 1 })
            .eq("code", order.coupon_code);
        }
      }
    }

    return new Response(JSON.stringify({ ok: true, order_id: orderId, status: newStatus }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  } catch (err) {
    return new Response(
      JSON.stringify({ error: err instanceof Error ? err.message : "Webhook error" }),
      { status: 500, headers: { "Content-Type": "application/json" } }
    );
  }
});
