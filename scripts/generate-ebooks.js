#!/usr/bin/env node
"use strict";

const fs = require("fs");
const path = require("path");

const BASE_URL = "https://ebookhub.my.id";
const SUPABASE_URL = process.env.SUPABASE_URL || "https://ktjzruzychqraqttcsbv.supabase.co";
const SUPABASE_KEY = process.env.SUPABASE_KEY || "sb_publishable_py8jEx77LsUbCUuB70gOdQ_yzrfpwsK";

const ROOT_DIR = path.resolve(__dirname, "..");
const PRODUK_DIR = path.join(ROOT_DIR, "produk");
const SITEMAP_PATH = path.join(ROOT_DIR, "sitemap.xml");
const LLMS_PATH = path.join(ROOT_DIR, "llms.txt");

const CSP_CONTENT =
    "default-src 'self'; script-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net https://www.googletagmanager.com https://accounts.google.com https://app.sandbox.midtrans.com https://app.midtrans.com; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://accounts.google.com; font-src 'self' https://fonts.gstatic.com; frame-src 'self' https://accounts.google.com https://app.sandbox.midtrans.com https://app.midtrans.com; img-src 'self' data: blob: https://ktjzruzychqraqttcsbv.supabase.co https://*.googleusercontent.com https://www.google-analytics.com; connect-src 'self' https://ktjzruzychqraqttcsbv.supabase.co wss://ktjzruzychqraqttcsbv.supabase.co https://cdn.jsdelivr.net https://accounts.google.com https://www.google-analytics.com https://region1.google-analytics.com https://app.sandbox.midtrans.com https://app.midtrans.com; object-src 'none'; base-uri 'self'; form-action 'self'";

const CORE_PAGES = [
    { path: "/", priority: "1.0", freq: "daily" },
    { path: "/produk/", priority: "0.9", freq: "daily" },
    { path: "/about.html", priority: "0.7", freq: "monthly" },
    { path: "/contact.html", priority: "0.7", freq: "monthly" },
    { path: "/privacy.html", priority: "0.5", freq: "yearly" },
    { path: "/terms.html", priority: "0.5", freq: "yearly" },
    { path: "/refund.html", priority: "0.5", freq: "yearly" },
];

function slugifySeo(text, maxLen = 60) {
    let s = String(text || "")
        .normalize("NFKD")
        .replace(/[\u0300-\u036f]/g, "")
        .toLowerCase()
        .replace(/&/g, " dan ")
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "")
        .replace(/-{2,}/g, "-");

    if (!s) return "";
    if (s.length <= maxLen) return s;

    const cut = s.slice(0, maxLen);
    const lastDash = cut.lastIndexOf("-");
    if (lastDash >= Math.floor(maxLen * 0.5)) {
        return cut.slice(0, lastDash).replace(/-+$/g, "");
    }
    return cut.replace(/-+$/g, "");
}

function escapeHtml(value) {
    return String(value ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
}

function escapeXml(value) {
    return String(value ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&apos;");
}

function serializeJsonLd(obj) {
    return JSON.stringify(obj).replace(/</g, "\\u003c");
}

function cleanText(value, maxLen = 160) {
    const cleaned = String(value ?? "")
        .replace(/\r\n|\r|\n/g, " ")
        .replace(/\s+/g, " ")
        .trim();
    if (!cleaned) return "";
    if (cleaned.length <= maxLen) return cleaned;
    const cut = cleaned.slice(0, Math.max(0, maxLen - 1));
    const lastSpace = cut.lastIndexOf(" ");
    const trimmed = lastSpace > Math.floor(maxLen * 0.6) ? cut.slice(0, lastSpace) : cut;
    return `${trimmed.trimEnd()}…`;
}

function formatRupiah(amount) {
    const n = Number(amount || 0);
    return "Rp " + Math.round(n).toLocaleString("id-ID");
}

function getDiscountPercent(price, originalPrice) {
    const p = Number(price || 0);
    const o = Number(originalPrice || 0);
    if (o > p && o > 0) {
        return Math.round(((o - p) / o) * 100);
    }
    return 0;
}

function toAbsoluteImageUrl(imgUrl) {
    if (!imgUrl) return `${BASE_URL}/assets/images/og-image.jpg`;
    const trimmed = String(imgUrl).trim();
    if (/^https?:\/\//i.test(trimmed)) return trimmed;
    if (trimmed.startsWith("/")) return `${BASE_URL}${trimmed}`;
    return `${BASE_URL}/${trimmed}`;
}

function formatDescriptionHtml(rawDesc) {
    const text = String(rawDesc || "").trim();
    if (!text) return "<p>Produk digital resmi tersedia di EbookHub dengan akses instan setelah pembayaran lunas.</p>";
    const paragraphs = text
        .split(/\n{2,}/)
        .map((p) => p.trim())
        .filter(Boolean);
    return paragraphs
        .map((p) => `<p>${escapeHtml(p).replace(/\n/g, "<br>")}</p>`)
        .join("\n                        ");
}

function assignCleanSlugs(products) {
    const baseCounts = new Map();
    for (const p of products) {
        const base = slugifySeo(p.title || p.slug || "produk", 60) || "produk";
        baseCounts.set(base, (baseCounts.get(base) || 0) + 1);
    }

    const used = new Set();
    return products.map((p) => {
        const base = slugifySeo(p.title || p.slug || "produk", 60) || "produk";
        let finalSlug = base;
        if ((baseCounts.get(base) || 0) > 1 || used.has(finalSlug)) {
            const suffix = String(p.id || "").replace(/[^a-z0-9]/gi, "").slice(0, 4).toLowerCase() || "item";
            finalSlug = `${base}-${suffix}`;
        }
        let counter = 2;
        while (used.has(finalSlug)) {
            finalSlug = `${base}-${counter++}`;
        }
        used.add(finalSlug);
        return {
            ...p,
            seoSlug: finalSlug,
            seoPath: `/produk/${finalSlug}/`,
            seoUrl: `${BASE_URL}/produk/${finalSlug}/`,
        };
    });
}

async function fetchProductsFromSupabase() {
    const selectCols =
        "id,slug,title,short_title,category,type,format,price,original_price,seller_id,seller,seller_verified,pages,size,rating,sales,image,images,preview_url,description,published,created_at";
    const url = `${SUPABASE_URL}/rest/v1/products?select=${encodeURIComponent(selectCols)}&order=created_at.desc`;

    const res = await fetch(url, {
        headers: {
            apikey: SUPABASE_KEY,
            Authorization: `Bearer ${SUPABASE_KEY}`,
            Accept: "application/json",
        },
    });

    if (!res.ok) {
        const errText = await res.text().catch(() => "");
        throw new Error(`Supabase HTTP ${res.status}: ${errText.slice(0, 200)}`);
    }

    const rows = await res.json();
    if (!Array.isArray(rows)) {
        throw new Error("Respons Supabase bukan array produk.");
    }

    return rows.map((row) => ({
        id: row.id,
        slug: row.slug || "",
        title: String(row.title || "Produk Digital").trim(),
        shortTitle: row.short_title || String(row.title || "").slice(0, 32),
        category: String(row.category || "Produk Digital").trim(),
        type: String(row.type || "Produk Digital").trim(),
        format: String(row.format || row.type || "File Digital").trim(),
        price: Number(row.price || 0),
        originalPrice: Number(row.original_price || 0),
        sellerId: row.seller_id || "",
        seller: String(row.seller || "EbookHub").trim(),
        sellerVerified: row.seller_verified !== false,
        pages: String(row.pages || "File Digital").trim(),
        size: String(row.size || "Instan").trim(),
        rating: Number(row.rating || 5.0),
        sales: Number(row.sales || 0),
        image: toAbsoluteImageUrl(row.image),
        images: Array.isArray(row.images) && row.images.length
            ? row.images.map(toAbsoluteImageUrl)
            : [toAbsoluteImageUrl(row.image)],
        previewUrl: row.preview_url || "",
        published: String(row.published || row.created_at || new Date().toISOString()).slice(0, 10),
        description: String(row.description || "").trim(),
    }));
}

function buildProductHtml(product, relatedProducts) {
    const titleBase = cleanText(product.title, 54);
    const pageTitle = `${titleBase} — EbookHub`;
    const priceText = formatRupiah(product.price);
    const disc = getDiscountPercent(product.price, product.originalPrice);

    const rawDescSnippet = cleanText(product.description, 115);
    const metaDesc = cleanText(
        rawDescSnippet
            ? `${rawDescSnippet} Harga ${priceText} di EbookHub. Akses instan 24 jam via Midtrans.`
            : `Beli ${product.title} (${product.category}) dari ${product.seller} seharga ${priceText} di EbookHub. Akses file digital instan 24 jam.`,
        158
    );

    const productSchema = {
        "@context": "https://schema.org",
        "@type": "Product",
        name: product.title,
        description: cleanText(product.description, 500) || metaDesc,
        image: product.images,
        sku: String(product.id),
        category: product.category,
        brand: {
            "@type": "Brand",
            name: product.seller,
        },
        offers: {
            "@type": "Offer",
            url: product.seoUrl,
            priceCurrency: "IDR",
            price: product.price,
            availability: "https://schema.org/InStock",
            itemCondition: "https://schema.org/NewCondition",
            seller: {
                "@type": "Organization",
                name: product.seller,
            },
        },
    };

    if (product.rating > 0 && product.sales > 0) {
        productSchema.aggregateRating = {
            "@type": "AggregateRating",
            ratingValue: Number(product.rating).toFixed(1),
            bestRating: "5",
            worstRating: "1",
            ratingCount: Math.max(1, product.sales),
        };
    }

    const breadcrumbSchema = {
        "@context": "https://schema.org",
        "@type": "BreadcrumbList",
        itemListElement: [
            { "@type": "ListItem", position: 1, name: "Beranda", item: `${BASE_URL}/` },
            { "@type": "ListItem", position: 2, name: "Produk", item: `${BASE_URL}/produk/` },
            { "@type": "ListItem", position: 3, name: product.title, item: product.seoUrl },
        ],
    };

    const storeHref = product.sellerId
        ? `/store.html?seller=${encodeURIComponent(product.sellerId)}`
        : "";

    const galleryThumbsHtml = product.images.length > 1
        ? `
                        <div class="detail-thumbs" id="staticProductThumbs">
                            ${product.images.map((src, idx) => `
                            <button type="button" class="detail-thumb-btn ${idx === 0 ? "active" : ""}" data-thumb-src="${escapeHtml(src)}" aria-label="Foto ${idx + 1}">
                                <img src="${escapeHtml(src)}" alt="${escapeHtml(product.title)} - foto ${idx + 1}" loading="lazy" decoding="async">
                            </button>`).join("")}
                        </div>`
        : "";

    const relatedHtml = relatedProducts.length > 0
        ? `
        <section class="related-products-section" style="margin-top:44px;">
            <div style="display:flex;align-items:baseline;justify-content:space-between;gap:12px;margin-bottom:18px;flex-wrap:wrap;">
                <h2 style="font-family:var(--font-serif);font-size:1.45rem;margin:0;">Produk Digital Lainnya di EbookHub</h2>
                <a href="/produk/" style="font-size:0.9rem;font-weight:600;color:var(--brand);text-decoration:none;">Lihat Semua Produk &rarr;</a>
            </div>
            <div class="related-grid" style="display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:16px;">
                ${relatedProducts.map((rel) => `
                <article class="product-card" style="display:flex;flex-direction:column;background:var(--surface,#fff);border:1px solid var(--border);border-radius:var(--r-md,14px);overflow:hidden;">
                    <a href="${escapeHtml(rel.seoPath)}" style="display:block;aspect-ratio:1/1;overflow:hidden;background:var(--bg);text-decoration:none;">
                        <img src="${escapeHtml(rel.image)}" alt="${escapeHtml(rel.title)}" loading="lazy" decoding="async" style="width:100%;height:100%;object-fit:cover;display:block;">
                    </a>
                    <div style="padding:14px;display:flex;flex-direction:column;gap:6px;flex:1;">
                        <span style="font-size:0.74rem;font-weight:600;color:var(--brand);text-transform:uppercase;letter-spacing:0.04em;">${escapeHtml(rel.category)}</span>
                        <h3 style="font-size:0.98rem;line-height:1.35;margin:0;font-weight:600;">
                            <a href="${escapeHtml(rel.seoPath)}" style="color:var(--ink);text-decoration:none;">${escapeHtml(cleanText(rel.title, 64))}</a>
                        </h3>
                        <div style="margin-top:auto;padding-top:8px;font-weight:700;color:var(--ink);font-variant-numeric:tabular-nums;">${escapeHtml(formatRupiah(rel.price))}</div>
                    </div>
                </article>`).join("")}
            </div>
        </section>`
        : "";

    const cartPayload = serializeJsonLd({
        id: product.id,
        title: product.title,
        shortTitle: product.shortTitle,
        price: product.price,
        image: product.image,
        type: product.type || product.format,
        seller: product.seller,
        seoUrl: product.seoUrl,
    });

    return `<!DOCTYPE html>
<html lang="id">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <meta name="referrer" content="strict-origin-when-cross-origin">
    <meta http-equiv="Content-Security-Policy" content="${escapeHtml(CSP_CONTENT)}">
    <title>${escapeHtml(pageTitle)}</title>
    <meta name="description" content="${escapeHtml(metaDesc)}">
    <meta name="robots" content="index, follow, max-image-preview:large">
    <link rel="canonical" href="${escapeHtml(product.seoUrl)}">
    <link rel="alternate" type="text/plain" title="LLMs Context" href="/llms.txt">
    <meta property="og:type" content="product">
    <meta property="og:site_name" content="EbookHub">
    <meta property="og:locale" content="id_ID">
    <meta property="og:title" content="${escapeHtml(product.title)}">
    <meta property="og:description" content="${escapeHtml(metaDesc)}">
    <meta property="og:url" content="${escapeHtml(product.seoUrl)}">
    <meta property="og:image" content="${escapeHtml(product.image)}">
    <meta property="og:image:alt" content="${escapeHtml(product.title)}">
    <meta property="product:price:amount" content="${product.price}">
    <meta property="product:price:currency" content="IDR">
    <meta name="twitter:card" content="summary_large_image">
    <meta name="twitter:title" content="${escapeHtml(product.title)}">
    <meta name="twitter:description" content="${escapeHtml(metaDesc)}">
    <meta name="twitter:image" content="${escapeHtml(product.image)}">
    <link rel="icon" href="/favicon.ico">
    <link rel="apple-touch-icon" href="/favicon-180x180.png">
    <link rel="preconnect" href="https://ktjzruzychqraqttcsbv.supabase.co" crossorigin>
    <link rel="preconnect" href="https://cdn.jsdelivr.net" crossorigin>
    <link rel="preconnect" href="https://fonts.googleapis.com">
    <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
    <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=DM+Sans:ital,opsz,wght@0,9..40,400;0,9..40,500;0,9..40,600;0,9..40,700;1,9..40,400&family=Newsreader:ital,opsz,wght@0,6..72,500;0,6..72,600;0,6..72,700;1,6..72,400&display=swap" media="print" onload="this.media='all'">
    <noscript><link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=DM+Sans:ital,opsz,wght@0,9..40,400;0,9..40,500;0,9..40,600;0,9..40,700;1,9..40,400&family=Newsreader:ital,opsz,wght@0,6..72,500;0,6..72,600;0,6..72,700;1,6..72,400&display=swap"></noscript>
    <link rel="stylesheet" href="/assets/css/style.min.css?v=30">
    <script type="application/ld+json">${serializeJsonLd(productSchema)}</script>
    <script type="application/ld+json">${serializeJsonLd(breadcrumbSchema)}</script>
</head>
<body>
    <header class="navbar">
        <div class="container navbar-inner">
            <a href="/" class="brand">
                <img src="/assets/images/logo/logo.webp" alt="Logo EbookHub" width="34" height="34" decoding="async">
                <span>EbookHub</span>
            </a>
            <nav class="nav-links" aria-label="Navigasi Utama">
                <a href="/#katalog">Katalog</a>
                <a href="/produk/">Semua Produk</a>
                <a href="/#jual-produk">Jual Produk</a>
                <a href="/about.html">Tentang</a>
                <a href="/contact.html">Kontak</a>
            </nav>
            <div class="nav-actions">
                <div class="auth-buttons" id="authNavArea"></div>
            </div>
        </div>
    </header>

    <main class="container" style="padding:28px 20px 64px;max-width:1040px;">
        <nav aria-label="Breadcrumb" style="font-size:0.86rem;color:var(--muted);margin-bottom:18px;display:flex;flex-wrap:wrap;gap:6px;align-items:center;">
            <a href="/" style="color:var(--brand);text-decoration:none;font-weight:500;">Beranda</a>
            <span aria-hidden="true">/</span>
            <a href="/produk/" style="color:var(--brand);text-decoration:none;font-weight:500;">Produk</a>
            <span aria-hidden="true">/</span>
            <span aria-current="page" style="color:var(--ink);">${escapeHtml(cleanText(product.title, 60))}</span>
        </nav>

        <article class="content-card" style="margin-top:0;">
            <div class="detail-modal-grid">
                <div>
                    <div class="detail-modal-img">
                        <img id="staticProductMainImg" src="${escapeHtml(product.image)}" alt="${escapeHtml(product.title)}" fetchpriority="high" decoding="async">
                    </div>${galleryThumbsHtml}
                    <div class="detail-specs">
                        <div><span>Format</span><strong>${escapeHtml(product.format)}</strong></div>
                        <div><span>Isi / Ukuran</span><strong>${escapeHtml(product.pages || product.size)}</strong></div>
                        <div><span>Penjual</span><strong>${storeHref ? `<a href="${escapeHtml(storeHref)}" class="seller-chip-link">${escapeHtml(product.seller)}</a>` : escapeHtml(product.seller)}</strong></div>
                        <div><span>Pengiriman</span><strong style="color:var(--brand);">Instan 24 Jam</strong></div>
                    </div>
                </div>

                <div>
                    <span class="section-kicker">${escapeHtml(product.category)}</span>
                    <h1 style="font-family:var(--font-serif);font-size:clamp(1.55rem,3vw,2.05rem);line-height:1.22;margin:8px 0 10px;text-wrap:balance;">${escapeHtml(product.title)}</h1>
                    <div style="font-size:0.88rem;color:var(--muted);margin-bottom:16px;">
                        <strong style="color:var(--ink);">&#9733; ${Number(product.rating || 5).toFixed(1)}</strong> · ${Number(product.sales || 0).toLocaleString("id-ID")} terjual · Akses Permanen
                    </div>

                    <div style="padding:16px 18px;background:var(--bg);border:1px solid var(--border);border-radius:var(--r-sm);margin-bottom:18px;display:flex;align-items:baseline;gap:10px;flex-wrap:wrap;">
                        <strong style="font-size:1.65rem;color:var(--ink);font-variant-numeric:tabular-nums;">${escapeHtml(priceText)}</strong>
                        ${product.originalPrice > product.price ? `<span class="price-old">${escapeHtml(formatRupiah(product.originalPrice))}</span>` : ""}
                        ${disc > 0 ? `<span class="badge-discount">Hemat ${disc}%</span>` : ""}
                    </div>

                    <div style="display:flex;gap:10px;flex-wrap:wrap;margin-bottom:22px;">
                        <button type="button" class="btn btn-primary btn-lg" id="staticBuyNowBtn" style="flex:1 1 180px;">Beli Sekarang</button>
                        <button type="button" class="btn btn-secondary btn-lg" id="staticAddCartBtn">+ Keranjang</button>
                        <button type="button" class="btn btn-ghost btn-lg" id="staticShareBtn">Bagikan</button>
                    </div>

                    <div class="product-detail-desc" style="margin-bottom:20px;line-height:1.7;">
                        ${formatDescriptionHtml(product.description)}
                    </div>

                    <div style="padding:14px 16px;background:var(--bg);border:1px solid var(--border);border-radius:var(--r-sm);font-size:0.86rem;color:var(--muted);line-height:1.6;">
                        <strong style="color:var(--ink);display:block;margin-bottom:4px;">Jaminan Transaksi EbookHub</strong>
                        Pembayaran otomatis &amp; aman via Midtrans (QRIS, GoPay, ShopeePay, Virtual Account Bank). File langsung tersedia di menu <strong>Akun Saya &rarr; Pembelian</strong> 24 jam nonstop, dilindungi garansi pelaporan kendala 3&times;24 jam.
                    </div>
                </div>
            </div>
        </article>${relatedHtml}
    </main>

    <footer class="footer">
        <div class="container">
            <div class="footer-bottom" style="border-top:none;padding-top:0;">
                <span>&copy; 2026 EbookHub. Seluruh hak cipta dilindungi.</span>
                <div style="display:flex;gap:16px;flex-wrap:wrap;">
                    <a href="/">Beranda</a>
                    <a href="/produk/">Semua Produk</a>
                    <a href="/about.html">Tentang</a>
                    <a href="/contact.html">Kontak</a>
                    <a href="/refund.html">Refund</a>
                </div>
            </div>
        </div>
    </footer>

    <script defer src="https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2"></script>
    <script defer src="/assets/js/supabase-client.min.js?v=7"></script>
    <script defer src="/assets/js/data.min.js?v=16"></script>
    <script defer src="/assets/js/auth.min.js?v=24"></script>
    <script>
        (function () {
            var PRODUCT = ${cartPayload};
            var CART_KEY = "ebookhub_cart_v2";

            function addStaticProductToCart(goCheckout) {
                var cart = [];
                try { cart = JSON.parse(localStorage.getItem(CART_KEY) || "[]"); } catch (_) { cart = []; }
                if (!Array.isArray(cart)) cart = [];
                var exists = cart.some(function (item) { return String(item.id) === String(PRODUCT.id); });
                if (!exists) {
                    cart.push({
                        id: PRODUCT.id,
                        title: PRODUCT.title,
                        price: PRODUCT.price,
                        image: PRODUCT.image,
                        type: PRODUCT.type
                    });
                    try { localStorage.setItem(CART_KEY, JSON.stringify(cart)); } catch (_) {}
                }
                if (goCheckout) {
                    window.location.href = "/?checkout=1";
                } else if (window.EbookHubAuth && typeof window.EbookHubAuth.showToast === "function") {
                    window.EbookHubAuth.showToast(
                        exists ? "Produk sudah ada di keranjang." : '"' + (PRODUCT.shortTitle || PRODUCT.title) + '" ditambahkan ke keranjang.',
                        exists ? "info" : "success"
                    );
                } else {
                    alert(exists ? "Produk sudah ada di keranjang." : "Produk ditambahkan ke keranjang.");
                }
            }

            document.getElementById("staticBuyNowBtn")?.addEventListener("click", function () {
                addStaticProductToCart(true);
            });
            document.getElementById("staticAddCartBtn")?.addEventListener("click", function () {
                addStaticProductToCart(false);
            });
            document.getElementById("staticShareBtn")?.addEventListener("click", async function () {
                var shareData = { title: PRODUCT.title + " — EbookHub", text: 'Lihat "' + PRODUCT.title + '" di EbookHub:', url: PRODUCT.seoUrl };
                if (navigator.share) {
                    try { await navigator.share(shareData); return; } catch (err) { if (err && err.name === "AbortError") return; }
                }
                try {
                    await navigator.clipboard.writeText(PRODUCT.seoUrl);
                    window.EbookHubAuth?.showToast("Link produk berhasil disalin!", "success");
                } catch (_) {
                    prompt("Salin link produk berikut:", PRODUCT.seoUrl);
                }
            });

            document.querySelectorAll("#staticProductThumbs [data-thumb-src]").forEach(function (btn) {
                btn.addEventListener("click", function () {
                    var mainImg = document.getElementById("staticProductMainImg");
                    if (mainImg) mainImg.src = btn.getAttribute("data-thumb-src");
                    document.querySelectorAll("#staticProductThumbs [data-thumb-src]").forEach(function (b) { b.classList.remove("active"); });
                    btn.classList.add("active");
                });
            });
        })();
    </script>
</body>
</html>
`;
}

function buildProdukIndexHtml(products) {
    const pageTitle = "Daftar Produk Digital Terverifikasi — EbookHub";
    const metaDesc = `Jelajahi ${products.length} produk digital pilihan di EbookHub: e-book panduan praktis, template Notion & Excel, worksheet edukasi anak, dan e-course siap pakai.`;

    const itemListSchema = {
        "@context": "https://schema.org",
        "@type": "CollectionPage",
        name: "Katalog Produk Digital EbookHub",
        description: metaDesc,
        url: `${BASE_URL}/produk/`,
        mainEntity: {
            "@type": "ItemList",
            numberOfItems: products.length,
            itemListElement: products.map((p, idx) => ({
                "@type": "ListItem",
                position: idx + 1,
                url: p.seoUrl,
                name: p.title,
            })),
        },
    };

    const breadcrumbSchema = {
        "@context": "https://schema.org",
        "@type": "BreadcrumbList",
        itemListElement: [
            { "@type": "ListItem", position: 1, name: "Beranda", item: `${BASE_URL}/` },
            { "@type": "ListItem", position: 2, name: "Produk", item: `${BASE_URL}/produk/` },
        ],
    };

    const cardsHtml = products.map((p) => {
        const disc = getDiscountPercent(p.price, p.originalPrice);
        return `
            <article class="product-card" style="display:flex;flex-direction:column;background:var(--surface,#fff);border:1px solid var(--border);border-radius:var(--r-md,14px);overflow:hidden;">
                <a href="${escapeHtml(p.seoPath)}" style="display:block;aspect-ratio:1/1;overflow:hidden;background:var(--bg);text-decoration:none;">
                    <img src="${escapeHtml(p.image)}" alt="${escapeHtml(p.title)}" loading="lazy" decoding="async" style="width:100%;height:100%;object-fit:cover;display:block;">
                </a>
                <div style="padding:16px;display:flex;flex-direction:column;gap:8px;flex:1;">
                    <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
                        <span style="font-size:0.74rem;font-weight:700;color:var(--brand);text-transform:uppercase;letter-spacing:0.04em;">${escapeHtml(p.category)}</span>
                        ${disc > 0 ? `<span class="badge-discount">-${disc}%</span>` : ""}
                    </div>
                    <h2 style="font-size:1.02rem;line-height:1.35;margin:0;font-weight:600;">
                        <a href="${escapeHtml(p.seoPath)}" style="color:var(--ink);text-decoration:none;">${escapeHtml(p.title)}</a>
                    </h2>
                    <p style="font-size:0.86rem;color:var(--muted);margin:0;line-height:1.5;">${escapeHtml(cleanText(p.description, 100))}</p>
                    <div style="margin-top:auto;padding-top:10px;display:flex;align-items:baseline;justify-content:space-between;gap:8px;">
                        <strong style="font-size:1.05rem;color:var(--ink);font-variant-numeric:tabular-nums;">${escapeHtml(formatRupiah(p.price))}</strong>
                        <span style="font-size:0.8rem;color:var(--muted);">${escapeHtml(p.seller)}</span>
                    </div>
                </div>
            </article>`;
    }).join("\n");

    return `<!DOCTYPE html>
<html lang="id">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <meta name="referrer" content="strict-origin-when-cross-origin">
    <meta http-equiv="Content-Security-Policy" content="${escapeHtml(CSP_CONTENT)}">
    <title>${escapeHtml(pageTitle)}</title>
    <meta name="description" content="${escapeHtml(metaDesc)}">
    <meta name="robots" content="index, follow, max-image-preview:large">
    <link rel="canonical" href="${BASE_URL}/produk/">
    <link rel="alternate" type="text/plain" title="LLMs Context" href="/llms.txt">
    <meta property="og:type" content="website">
    <meta property="og:site_name" content="EbookHub">
    <meta property="og:locale" content="id_ID">
    <meta property="og:title" content="${escapeHtml(pageTitle)}">
    <meta property="og:description" content="${escapeHtml(metaDesc)}">
    <meta property="og:url" content="${BASE_URL}/produk/">
    <meta property="og:image" content="${BASE_URL}/assets/images/og-image.jpg">
    <meta name="twitter:card" content="summary_large_image">
    <meta name="twitter:title" content="${escapeHtml(pageTitle)}">
    <meta name="twitter:description" content="${escapeHtml(metaDesc)}">
    <meta name="twitter:image" content="${BASE_URL}/assets/images/og-image.jpg">
    <link rel="icon" href="/favicon.ico">
    <link rel="apple-touch-icon" href="/favicon-180x180.png">
    <link rel="preconnect" href="https://ktjzruzychqraqttcsbv.supabase.co" crossorigin>
    <link rel="preconnect" href="https://fonts.googleapis.com">
    <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
    <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=DM+Sans:ital,opsz,wght@0,9..40,400;0,9..40,500;0,9..40,600;0,9..40,700;1,9..40,400&family=Newsreader:ital,opsz,wght@0,6..72,500;0,6..72,600;0,6..72,700;1,6..72,400&display=swap" media="print" onload="this.media='all'">
    <noscript><link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=DM+Sans:ital,opsz,wght@0,9..40,400;0,9..40,500;0,9..40,600;0,9..40,700;1,9..40,400&family=Newsreader:ital,opsz,wght@0,6..72,500;0,6..72,600;0,6..72,700;1,6..72,400&display=swap"></noscript>
    <link rel="stylesheet" href="/assets/css/style.min.css?v=30">
    <script type="application/ld+json">${serializeJsonLd(itemListSchema)}</script>
    <script type="application/ld+json">${serializeJsonLd(breadcrumbSchema)}</script>
</head>
<body>
    <header class="navbar">
        <div class="container navbar-inner">
            <a href="/" class="brand">
                <img src="/assets/images/logo/logo.webp" alt="Logo EbookHub" width="34" height="34" decoding="async">
                <span>EbookHub</span>
            </a>
            <nav class="nav-links" aria-label="Navigasi Utama">
                <a href="/#katalog">Katalog</a>
                <a href="/produk/" aria-current="page">Semua Produk</a>
                <a href="/#jual-produk">Jual Produk</a>
                <a href="/about.html">Tentang</a>
                <a href="/contact.html">Kontak</a>
            </nav>
            <div class="nav-actions">
                <div class="auth-buttons" id="authNavArea"></div>
            </div>
        </div>
    </header>

    <main class="container" style="padding:32px 20px 64px;">
        <nav aria-label="Breadcrumb" style="font-size:0.86rem;color:var(--muted);margin-bottom:14px;">
            <a href="/" style="color:var(--brand);text-decoration:none;font-weight:500;">Beranda</a> / <span aria-current="page">Produk</span>
        </nav>

        <div style="margin-bottom:28px;">
            <span class="section-kicker">Direktori Produk Digital</span>
            <h1 style="font-family:var(--font-serif);font-size:clamp(1.8rem,3.5vw,2.45rem);margin:6px 0 8px;">Semua Produk Digital di EbookHub</h1>
            <p style="color:var(--muted);max-width:680px;margin:0;line-height:1.6;">
                Tersedia <strong>${products.length} produk digital</strong> terverifikasi — e-book, template Notion &amp; Excel, worksheet edukasi, hingga e-course siap pakai dengan akses instan 24 jam.
            </p>
        </div>

        <section aria-label="Daftar Produk" style="display:grid;grid-template-columns:repeat(auto-fill,minmax(250px,1fr));gap:20px;">
${cardsHtml}
        </section>
    </main>

    <footer class="footer">
        <div class="container">
            <div class="footer-bottom" style="border-top:none;padding-top:0;">
                <span>&copy; 2026 EbookHub. Seluruh hak cipta dilindungi.</span>
                <div style="display:flex;gap:16px;flex-wrap:wrap;">
                    <a href="/">Beranda</a>
                    <a href="/about.html">Tentang</a>
                    <a href="/contact.html">Kontak</a>
                    <a href="/privacy.html">Privasi</a>
                    <a href="/terms.html">Ketentuan</a>
                    <a href="/refund.html">Refund</a>
                </div>
            </div>
        </div>
    </footer>

    <script defer src="https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2"></script>
    <script defer src="/assets/js/supabase-client.min.js?v=7"></script>
    <script defer src="/assets/js/data.min.js?v=16"></script>
    <script defer src="/assets/js/auth.min.js?v=24"></script>
</body>
</html>
`;
}

function writeSitemap(products) {
    const today = new Date().toISOString().split("T")[0];
    const entries = CORE_PAGES.map((p) => ({
        loc: `${BASE_URL}${p.path}`,
        lastmod: today,
        changefreq: p.freq,
        priority: p.priority,
    }));

    for (const p of products) {
        entries.push({
            loc: p.seoUrl,
            lastmod: /^\d{4}-\d{2}-\d{2}$/.test(p.published) ? p.published : today,
            changefreq: "weekly",
            priority: "0.8",
        });
    }

    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${entries
    .map(
        (e) => `  <url>
    <loc>${escapeXml(e.loc)}</loc>
    <lastmod>${escapeXml(e.lastmod)}</lastmod>
    <changefreq>${e.changefreq}</changefreq>
    <priority>${e.priority}</priority>
  </url>`
    )
    .join("\n")}
</urlset>
`;

    fs.writeFileSync(SITEMAP_PATH, xml, "utf8");
    return entries.length;
}

function writeLlmsTxt(products) {
    const today = new Date().toISOString().split("T")[0];
    const productLines = products.map((p) => {
        const title = p.title.replace(/[\[\]]/g, "\\$&");
        const desc = cleanText(p.description, 110);
        return `- [${title}](${p.seoUrl}): ${formatRupiah(p.price)} | Kategori: ${p.category} | Penjual: ${p.seller}${desc ? ` — ${desc}` : ""}`;
    });

    const content = `# EbookHub

> Marketplace jual beli produk digital Indonesia untuk e-book panduan praktis, template desain & Excel/Notion siap edit, modul e-course, dan worksheet edukasi dari kreator terverifikasi.

## Ringkasan Platform
- **Website resmi:** ${BASE_URL}/
- **Bahasa & wilayah:** Indonesia (\`id-ID\`), mata uang Rupiah (IDR)
- **Kategori utama:** Bisnis, Produktivitas, Worksheet, Template Desain, E-Course, Programming & AI
- **Akses produk:** Instan 24 jam melalui menu Akun Saya -> Pembelian setelah pembayaran terverifikasi lunas
- **Pembayaran:** Payment gateway resmi Midtrans (QRIS semua e-wallet & m-banking, GoPay, ShopeePay, dan Virtual Account BCA, Mandiri, BRI, BNI, Permata)
- **Verifikasi penjual:** Wajib melengkapi profil toko, nomor WhatsApp aktif, rekening pencairan, serta verifikasi kode OTP 6 digit ke email
- **Biaya platform & pencairan penjual:** Biaya layanan 5% per transaksi lunas (penjual menerima bersih 95%); minimal penarikan saldo Rp 25.000 ke rekening bank atau e-wallet terdaftar
- **Garansi & pelaporan kendala:** Tautan rusak atau file tidak sesuai deskripsi dapat dilaporkan maksimal 3x24 jam sejak pembayaran lunas sesuai Kebijakan Refund & Hak Cipta
- **Layanan pengguna:** support.ebookhub@gmail.com (Senin - Sabtu, 08.00 - 21.00 WIB)
- **Pembaruan katalog:** ${today} (${products.length} produk aktif)

## Halaman Utama
- [Beranda & Katalog Produk](${BASE_URL}/): Etalase produk digital terverifikasi, filter kategori, pencarian, dan FAQ.
- [Semua Produk Digital](${BASE_URL}/produk/): Indeks lengkap seluruh halaman produk digital aktif di EbookHub.
- [Tentang Kami](${BASE_URL}/about.html): Profil EbookHub, misi marketplace, dan jenis produk digital yang didukung.
- [Hubungi Kami](${BASE_URL}/contact.html): Formulir kontak resmi dan jam operasional layanan pengguna.
- [Kebijakan Privasi](${BASE_URL}/privacy.html): Tata kelola data pribadi mengacu UU PDP No. 27/2022.
- [Syarat & Ketentuan](${BASE_URL}/terms.html): Ketentuan pembeli, penjual terverifikasi, biaya platform 5%, dan pencairan dana.
- [Kebijakan Refund & Hak Cipta](${BASE_URL}/refund.html): Prosedur pengembalian dana dan pelaporan pelanggaran hak cipta (UU No. 28/2014).

## Daftar Produk Digital Aktif
${productLines.length ? productLines.join("\n") : "- Katalog sedang diperbarui."}

## Optional
- [Sitemap XML](${BASE_URL}/sitemap.xml): Daftar lengkap URL halaman utama dan seluruh produk aktif.
- [Robots.txt](${BASE_URL}/robots.txt): Kebijakan akses crawler mesin pencari dan AI.
`;

    fs.writeFileSync(LLMS_PATH, content, "utf8");
}

function syncProductDirectories(products) {
    fs.mkdirSync(PRODUK_DIR, { recursive: true });
    const activeSlugs = new Set(products.map((p) => p.seoSlug));

    // Hapus folder produk lama yang sudah dihapus dari Supabase
    for (const entry of fs.readdirSync(PRODUK_DIR, { withFileTypes: true })) {
        if (entry.isDirectory() && !activeSlugs.has(entry.name)) {
            fs.rmSync(path.join(PRODUK_DIR, entry.name), { recursive: true, force: true });
        }
    }

    // Generate halaman indeks /produk/index.html
    fs.writeFileSync(path.join(PRODUK_DIR, "index.html"), buildProdukIndexHtml(products), "utf8");

    // Generate setiap halaman produk /produk/<slug>/index.html
    for (const product of products) {
        const related = products
            .filter((other) => String(other.id) !== String(product.id))
            .sort((a, b) => Number(b.category === product.category) - Number(a.category === product.category))
            .slice(0, 4);

        const dir = path.join(PRODUK_DIR, product.seoSlug);
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(path.join(dir, "index.html"), buildProductHtml(product, related), "utf8");
    }
}

async function main() {
    const rawProducts = await fetchProductsFromSupabase();
    const products = assignCleanSlugs(rawProducts);

    syncProductDirectories(products);
    const sitemapCount = writeSitemap(products);
    writeLlmsTxt(products);

    console.log(`Berhasil generate ${products.length} halaman produk di /produk/<slug>/, ${sitemapCount} URL di sitemap.xml, dan memperbarui llms.txt.`);
}

main().catch((err) => {
    console.error("Gagal menjalankan generate-ebooks.js:", err.message || err);
    process.exit(1);
});
