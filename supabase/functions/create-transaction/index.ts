import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const ALLOWED_ORIGINS = new Set([
  "https://ebookhub.my.id",
  "https://www.ebookhub.my.id",
  "http://localhost:3000",
  "http://localhost:5500",
  "http://127.0.0.1:5500",
]);

function getCorsHeaders(req: Request): Record<string, string> {
  const origin = req.headers.get("origin") || "";
  const allowOrigin = ALLOWED_ORIGINS.has(origin) ? origin : "https://ebookhub.my.id";
  return {
    "Access-Control-Allow-Origin": allowOrigin,
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin",
  };
}

function calculateMidtransFee(amount: number, paymentMethod: string): number {
  if (amount <= 0) return 0;
  if (paymentMethod === "QRIS") {
    return Math.max(500, Math.ceil((amount * 0.01) / 100) * 100);
  }
  if (paymentMethod === "GoPay" || paymentMethod === "ShopeePay") {
    return Math.ceil((amount * 0.025) / 100) * 100;
  }
  if (paymentMethod === "Transfer Bank VA") {
    return 4500;
  }
  return Math.max(500, Math.ceil((amount * 0.01) / 100) * 100);
}

function mapEnabledPayments(paymentMethod: string): string[] | undefined {
  if (paymentMethod === "QRIS") return ["other_qris", "gopay", "shopeepay"];
  if (paymentMethod === "GoPay") return ["gopay"];
  if (paymentMethod === "ShopeePay") return ["shopeepay"];
  if (paymentMethod === "Transfer Bank VA") {
    return ["bca_va", "bni_va", "bri_va", "echannel", "permata_va", "other_va"];
  }
  return undefined;
}

Deno.serve(async (req: Request) => {
  const corsHeaders = getCorsHeaders(req);
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
    const supabaseAnonKey = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
    const supabaseServiceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
    const midtransServerKey = Deno.env.get("MIDTRANS_SERVER_KEY") ?? "";
    const isProduction = Deno.env.get("MIDTRANS_IS_PRODUCTION") === "true";

    const authHeader = req.headers.get("Authorization");
    if (!authHeader) {
      return new Response(JSON.stringify({ error: "Autentikasi diperlukan." }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const userClient = createClient(supabaseUrl, supabaseAnonKey, {
      global: { headers: { Authorization: authHeader } },
    });
    const { data: userData, error: userErr } = await userClient.auth.getUser();
    if (userErr || !userData?.user) {
      return new Response(JSON.stringify({ error: "Sesi tidak valid. Silakan login ulang." }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }
    const user = userData.user;

    const body = await req.json();
    const productIds: string[] = Array.isArray(body.product_ids)
      ? [...new Set(body.product_ids.map((id: unknown) => String(id)).filter(Boolean))]
      : [];
    const paymentMethod = String(body.payment_method || "QRIS");
    const couponCode = String(body.coupon_code || "").trim().toUpperCase();

    if (!productIds.length || productIds.length > 50) {
      return new Response(JSON.stringify({ error: "Keranjang kosong atau melebihi batas 50 item." }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const adminClient = createClient(supabaseUrl, supabaseServiceKey);

    const { data: products, error: prodErr } = await adminClient
      .from("products")
      .select("id, title, price, image, type, format, seller_id, sales")
      .in("id", productIds);

    if (prodErr || !products || !products.length) {
      return new Response(JSON.stringify({ error: "Produk tidak ditemukan di katalog." }), {
        status: 404,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const ownProduct = products.find((p) => p.seller_id === user.id);
    if (ownProduct) {
      return new Response(
        JSON.stringify({ error: `Anda tidak dapat membeli produk toko sendiri (${ownProduct.title}).` }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const subtotal = products.reduce((sum, p) => sum + Number(p.price || 0), 0);

    let discountAmount = 0;
    let appliedCouponCode: string | null = null;

    if (couponCode) {
      const { data: couponRes, error: couponErr } = await adminClient.rpc("validate_coupon", {
        p_code: couponCode,
        p_subtotal: subtotal,
      });
      if (couponErr || !couponRes?.valid) {
        return new Response(
          JSON.stringify({ error: couponRes?.message || "Kode promo tidak valid." }),
          { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }
      discountAmount = Number(couponRes.discount_amount || 0);
      appliedCouponCode = String(couponRes.code || couponCode);
    }

    const afterDiscount = Math.max(0, subtotal - discountAmount);
    const serviceFee = afterDiscount > 0 ? calculateMidtransFee(afterDiscount, paymentMethod) : 0;
    const grandTotal = afterDiscount + serviceFee;

    const orderItems = products.map((p) => ({
      id: p.id,
      title: p.title,
      price: Number(p.price || 0),
      image: p.image,
      type: p.type || p.format || "Produk Digital",
      seller_id: p.seller_id,
    }));

    const userName =
      user.user_metadata?.name ||
      user.user_metadata?.full_name ||
      (user.email || "Pembeli").split("@")[0];

    const orderId = `EH-${Date.now()}-${Math.floor(1000 + Math.random() * 9000)}`;

    if (grandTotal === 0) {
      if (appliedCouponCode) {
        const { data: consumed, error: consumeErr } = await adminClient.rpc("consume_coupon", {
          p_code: appliedCouponCode,
        });
        if (!consumeErr && consumed === false) {
          return new Response(
            JSON.stringify({ error: "Kuota kode promo sudah habis atau tidak lagi aktif." }),
            { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
          );
        }
        if (consumeErr) {
          const { data: cRow } = await adminClient
            .from("coupons")
            .select("used_count, usage_limit")
            .eq("code", appliedCouponCode)
            .maybeSingle();
          if (cRow) {
            if (Number(cRow.usage_limit || 0) > 0 && Number(cRow.used_count || 0) >= Number(cRow.usage_limit)) {
              return new Response(
                JSON.stringify({ error: "Kuota kode promo sudah habis." }),
                { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
              );
            }
            await adminClient
              .from("coupons")
              .update({ used_count: Number(cRow.used_count || 0) + 1 })
              .eq("code", appliedCouponCode);
          }
        }
      }

      const { error: insertErr } = await adminClient.from("orders").insert({
        id: orderId,
        user_id: user.id,
        user_email: user.email || "",
        user_name: userName,
        payment_method: "Kupon 100%",
        status: "paid",
        subtotal,
        discount_amount: discountAmount,
        service_fee: 0,
        coupon_code: appliedCouponCode,
        total: 0,
        paid_at: new Date().toISOString(),
        items: orderItems,
      });

      if (insertErr) {
        throw new Error(insertErr.message);
      }

      for (const p of products) {
        await adminClient
          .from("products")
          .update({ sales: Number(p.sales || 0) + 1 })
          .eq("id", p.id);
      }

      return new Response(
        JSON.stringify({
          order_id: orderId,
          status: "paid",
          free_checkout: true,
          total: 0,
        }),
        { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    if (!midtransServerKey) {
      return new Response(
        JSON.stringify({
          error: "MIDTRANS_SERVER_KEY belum dikonfigurasi di Supabase Edge Function Secrets.",
        }),
        { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const snapBaseUrl = isProduction
      ? "https://app.midtrans.com/snap/v1/transactions"
      : "https://app.sandbox.midtrans.com/snap/v1/transactions";

    const itemDetails: Array<{ id: string; price: number; quantity: number; name: string }> =
      products.map((p) => ({
        id: String(p.id).slice(0, 50),
        price: Number(p.price),
        quantity: 1,
        name: String(p.title || "Produk Digital").slice(0, 50),
      }));

    if (discountAmount > 0) {
      itemDetails.push({
        id: "DISCOUNT",
        price: -discountAmount,
        quantity: 1,
        name: `Diskon Kupon (${appliedCouponCode})`.slice(0, 50),
      });
    }

    if (serviceFee > 0) {
      itemDetails.push({
        id: "SERVICE_FEE",
        price: serviceFee,
        quantity: 1,
        name: `Biaya Layanan (${paymentMethod})`.slice(0, 50),
      });
    }

    const snapPayload: Record<string, unknown> = {
      transaction_details: {
        order_id: orderId,
        gross_amount: grandTotal,
      },
      item_details: itemDetails,
      customer_details: {
        first_name: userName.slice(0, 50),
        email: user.email || "",
      },
    };

    const enabledPayments = mapEnabledPayments(paymentMethod);
    if (enabledPayments) {
      snapPayload.enabled_payments = enabledPayments;
    }

    const basicAuth = btoa(`${midtransServerKey}:`);
    const midtransRes = await fetch(snapBaseUrl, {
      method: "POST",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
        Authorization: `Basic ${basicAuth}`,
      },
      body: JSON.stringify(snapPayload),
    });

    const midtransJson = await midtransRes.json();
    if (!midtransRes.ok || !midtransJson.token) {
      return new Response(
        JSON.stringify({
          error:
            midtransJson.error_messages?.join(", ") ||
            "Gagal membuat transaksi Midtrans.",
        }),
        { status: 502, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const { error: orderInsertErr } = await adminClient.from("orders").insert({
      id: orderId,
      user_id: user.id,
      user_email: user.email || "",
      user_name: userName,
      payment_method: paymentMethod,
      status: "pending",
      subtotal,
      discount_amount: discountAmount,
      service_fee: serviceFee,
      coupon_code: appliedCouponCode,
      total: grandTotal,
      snap_token: midtransJson.token,
      midtrans_order_id: orderId,
      items: orderItems,
    });

    if (orderInsertErr) {
      throw new Error(orderInsertErr.message);
    }

    return new Response(
      JSON.stringify({
        order_id: orderId,
        snap_token: midtransJson.token,
        redirect_url: midtransJson.redirect_url,
        total: grandTotal,
        is_production: isProduction,
      }),
      { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  } catch (err) {
    return new Response(
      JSON.stringify({ error: err instanceof Error ? err.message : "Terjadi kesalahan server." }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
});
