/* ==========================================================================
   EbookHub Marketplace — Katalog Produk Digital (Supabase)
   ========================================================================== */

const CATALOG_CACHE_KEY = "eh_catalog_cache_v1";
const CATALOG_CACHE_MAX_AGE_MS = 30 * 60 * 1000; // 30 menit stale window

let PRODUCTS_CACHE = [];
let PRODUCTS_LOADED = false;
let PRODUCTS_FINGERPRINT = "";

function computeProductsFingerprint(list) {
    if (!Array.isArray(list)) return "";
    return list.map(p => `${p.id}|${p.price}|${p.originalPrice}|${p.sales}|${p.rating}|${p.title}|${p.image}|${(p.description || "").length}`).join(";");
}

function hydrateProductsFromLocalCache() {
    try {
        const raw = localStorage.getItem(CATALOG_CACHE_KEY);
        if (!raw) return false;
        const parsed = JSON.parse(raw);
        if (!parsed || !Array.isArray(parsed.items) || !parsed.items.length) return false;
        if (Date.now() - Number(parsed.ts || 0) > CATALOG_CACHE_MAX_AGE_MS) return false;
        PRODUCTS_CACHE = parsed.items;
        PRODUCTS_LOADED = true;
        PRODUCTS_FINGERPRINT = computeProductsFingerprint(PRODUCTS_CACHE);
        return true;
    } catch (_) {
        return false;
    }
}

function saveProductsToLocalCache(items) {
    try {
        if (!Array.isArray(items)) return;
        const payload = JSON.stringify({ ts: Date.now(), items });
        if (payload.length <= 450000) {
            localStorage.setItem(CATALOG_CACHE_KEY, payload);
        }
    } catch (_) {}
}

// Hydrate cache secara sinkron agar katalog langsung tampil instan (~0 ms) pada kunjungan ulang
hydrateProductsFromLocalCache();

function mapDbProduct(row) {
    return {
        id: row.id,
        slug: row.slug,
        title: row.title,
        shortTitle: row.short_title || (row.title || "").slice(0, 24),
        category: row.category,
        type: row.type,
        format: row.format || row.type,
        price: Number(row.price || 0),
        originalPrice: Number(row.original_price || 0),
        sellerId: row.seller_id,
        seller: row.seller,
        sellerEmail: row.seller_email,
        sellerVerified: row.seller_verified !== false,
        pages: row.pages || "File Digital",
        size: row.size || "Instan",
        rating: Number(row.rating || 5.0),
        sales: Number(row.sales || 0),
        isCommunity: true,
        image: row.image,
        images: Array.isArray(row.images) && row.images.length ? row.images : (row.image ? [row.image] : []),
        drive: null,
        previewUrl: row.preview_url || "",
        published: row.published || (row.created_at || "").slice(0, 10),
        description: row.description
    };
}

const PUBLIC_PRODUCT_COLUMNS = "id, slug, title, short_title, category, type, format, price, original_price, seller_id, seller, seller_verified, pages, size, rating, sales, image, images, preview_url, description, published, created_at";

async function fetchProductsFromSupabase() {
    if (!window.sb) return PRODUCTS_CACHE;
    let { data, error } = await window.sb
        .from("products")
        .select(PUBLIC_PRODUCT_COLUMNS)
        .order("created_at", { ascending: false });

    if (error && /column .*(images|preview_url).* does not exist/i.test(error.message)) {
        const retry = await window.sb
            .from("products")
            .select(PUBLIC_PRODUCT_COLUMNS.replace("images, ", "").replace("preview_url, ", ""))
            .order("created_at", { ascending: false });
        data = retry.data;
        error = retry.error;
    }

    if (error) {
        console.warn("[EbookHub] Gagal memuat produk dari Supabase:", error.message);
        return PRODUCTS_CACHE;
    }

    const nextProducts = (data || []).map(mapDbProduct);
    const nextFingerprint = computeProductsFingerprint(nextProducts);
    const hadLoadedBefore = PRODUCTS_LOADED;
    const hasChanged = !hadLoadedBefore || nextFingerprint !== PRODUCTS_FINGERPRINT;

    PRODUCTS_CACHE = nextProducts;
    PRODUCTS_LOADED = true;
    PRODUCTS_FINGERPRINT = nextFingerprint;
    saveProductsToLocalCache(PRODUCTS_CACHE);

    if (hasChanged) {
        window.dispatchEvent(new CustomEvent("ebookhub:productschange", { detail: PRODUCTS_CACHE }));
    }
    return PRODUCTS_CACHE;
}

/* --------------------------------------------------------------------------
   Secure Product File Access (Dilindungi RLS Supabase di public.product_files)
   -------------------------------------------------------------------------- */
async function getSecureProductFileUrl(productId) {
    if (!window.sb || !productId) return null;
    const { data, error } = await window.sb
        .from("product_files")
        .select("file_url")
        .eq("product_id", productId)
        .maybeSingle();

    if (error) {
        console.warn("[EbookHub] Gagal memuat tautan file aman:", error.message);
        return null;
    }
    return data?.file_url || null;
}

async function saveSecureProductFileUrl(productId, sellerId, fileUrl) {
    if (!window.sb || !productId || !sellerId || !fileUrl) return { ok: false, missingTable: false };
    const { error } = await window.sb
        .from("product_files")
        .upsert({
            product_id: productId,
            seller_id: sellerId,
            file_url: fileUrl,
            updated_at: new Date().toISOString()
        }, { onConflict: "product_id" });

    if (error) {
        const missingTable = /relation .*product_files.* does not exist|could not find the table/i.test(error.message);
        return { ok: false, missingTable, error };
    }
    return { ok: true, missingTable: false };
}

async function openSecureProductFile(productId, fallbackUrl = null) {
    const showToast = window.EbookHubAuth?.showToast || (() => {});
    const safeUrl = window.EbookHubAuth?.sanitizeUrl || (u => u);

    if (!window.sb) {
        showToast("Koneksi Supabase belum siap.", "error");
        return;
    }

    // Buka tab terlebih dahulu agar tidak diblokir popup blocker mobile/Safari
    const newTab = window.open("about:blank", "_blank");
    if (newTab) {
        try {
            newTab.opener = null;
        } catch {}
    }

    try {
        let url = await getSecureProductFileUrl(productId);
        if (!url && fallbackUrl && /^https?:\/\//i.test(fallbackUrl)) {
            url = fallbackUrl;
        }
        const cleaned = safeUrl(url, true);
        if (!cleaned || cleaned === "#") {
            if (newTab && !newTab.closed) newTab.close();
            showToast("Tautan file belum tersedia atau Anda belum memiliki akses ke produk ini.", "error");
            return;
        }
        if (newTab && !newTab.closed) {
            newTab.location.href = cleaned;
        } else {
            window.location.href = cleaned;
        }
    } catch (err) {
        if (newTab && !newTab.closed) newTab.close();
        showToast("Gagal membuka tautan file: " + err.message, "error");
    }
}

async function compressImageToSquareWebp(file, maxSize = 800, quality = 0.84) {
    return new Promise((resolve, reject) => {
        const objUrl = URL.createObjectURL(file);
        const img = new Image();
        img.onload = () => {
            try {
                const side = Math.min(img.naturalWidth || img.width, img.naturalHeight || img.height);
                const sx = Math.floor(((img.naturalWidth || img.width) - side) / 2);
                const sy = Math.floor(((img.naturalHeight || img.height) - side) / 2);
                const target = Math.min(maxSize, side);

                const canvas = document.createElement("canvas");
                canvas.width = target;
                canvas.height = target;
                const ctx = canvas.getContext("2d");
                ctx.imageSmoothingEnabled = true;
                ctx.imageSmoothingQuality = "high";
                ctx.fillStyle = "#faf8f5";
                ctx.fillRect(0, 0, target, target);
                ctx.drawImage(img, sx, sy, side, side, 0, 0, target, target);

                URL.revokeObjectURL(objUrl);

                canvas.toBlob(blob => {
                    if (blob && blob.type === "image/webp") {
                        resolve(new File([blob], "cover.webp", { type: "image/webp" }));
                        return;
                    }
                    // Fallback ke JPEG jika browser tidak mendukung WebP encoding
                    canvas.toBlob(jpgBlob => {
                        if (jpgBlob) {
                            resolve(new File([jpgBlob], "cover.jpg", { type: "image/jpeg" }));
                        } else {
                            resolve(file);
                        }
                    }, "image/jpeg", quality);
                }, "image/webp", quality);
            } catch (err) {
                URL.revokeObjectURL(objUrl);
                reject(err);
            }
        };
        img.onerror = () => {
            URL.revokeObjectURL(objUrl);
            reject(new Error("Gagal membaca file gambar."));
        };
        img.src = objUrl;
    });
}

async function uploadCoverToSupabase(file, userId) {
    if (!window.sb || !file) return null;
    const optimized = await compressImageToSquareWebp(file, 800, 0.80);
    const ext = optimized.type === "image/webp" ? "webp" : "jpg";
    const path = `${userId}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
    const { error } = await window.sb.storage
        .from("product-covers")
        .upload(path, optimized, {
            cacheControl: "31536000",
            contentType: optimized.type,
            upsert: false
        });

    if (error) {
        throw new Error("Gagal mengunggah cover: " + error.message);
    }

    const { data } = window.sb.storage.from("product-covers").getPublicUrl(path);
    return data?.publicUrl || null;
}

async function uploadSellerAvatarToSupabase(file, userId) {
    if (!window.sb || !file || !userId) return null;
    const optimized = await compressImageToSquareWebp(file, 400, 0.86);
    const ext = optimized.type === "image/webp" ? "webp" : "jpg";
    const path = `${userId}/avatar-${Date.now()}-${Math.random().toString(36).slice(2, 6)}.${ext}`;
    const { error } = await window.sb.storage
        .from("product-covers")
        .upload(path, optimized, {
            cacheControl: "31536000",
            contentType: optimized.type,
            upsert: false
        });

    if (error) {
        throw new Error("Gagal mengunggah foto profil: " + error.message);
    }

    const { data } = window.sb.storage.from("product-covers").getPublicUrl(path);
    return data?.publicUrl || null;
}

window.uploadSellerAvatarToSupabase = uploadSellerAvatarToSupabase;

async function uploadProductPhotosToSupabase(photoItems, userId) {
    const urls = [];
    for (const item of photoItems) {
        if (item.file) {
            const uploadedUrl = await uploadCoverToSupabase(item.file, userId);
            if (uploadedUrl) urls.push(uploadedUrl);
        } else if (item.url) {
            urls.push(item.url);
        }
    }
    return urls.slice(0, 3);
}

async function createProductInSupabase(payload, photoItems) {
    if (!window.sb) throw new Error("Koneksi Supabase belum tersedia.");

    const imageUrls = await uploadProductPhotosToSupabase(photoItems || [], payload.seller_id);
    if (!imageUrls.length) {
        throw new Error("Wajib mengunggah minimal 1 foto produk.");
    }

    const { drive: secretDriveUrl, ...publicPayload } = payload;

    const rowWithImages = {
        ...publicPayload,
        drive: null,
        image: imageUrls[0],
        images: imageUrls
    };

    let { data, error } = await window.sb
        .from("products")
        .insert(rowWithImages)
        .select(PUBLIC_PRODUCT_COLUMNS)
        .single();

    // Fallback jika kolom `images` atau `preview_url` belum ditambahkan ke tabel products
    if (error && /column .*(images|preview_url).* does not exist/i.test(error.message)) {
        const { images, preview_url, ...rowFallback } = rowWithImages;
        const retry = await window.sb
            .from("products")
            .insert(rowFallback)
            .select(PUBLIC_PRODUCT_COLUMNS.replace("images, ", "").replace("preview_url, ", ""))
            .single();
        data = retry.data;
        error = retry.error;
    }

    // Fallback sementara jika schema.sql baru (drive nullable + product_files) belum dijalankan di Supabase
    if (error && /null value in column "drive"|products_drive_url_chk/i.test(error.message)) {
        const retryLegacy = await window.sb
            .from("products")
            .insert({ ...rowWithImages, drive: secretDriveUrl })
            .select(PUBLIC_PRODUCT_COLUMNS)
            .single();
        data = retryLegacy.data;
        error = retryLegacy.error;
    }

    if (error) {
        throw new Error(error.message);
    }

    if (secretDriveUrl && data?.id) {
        const fileRes = await saveSecureProductFileUrl(data.id, payload.seller_id, secretDriveUrl);
        if (!fileRes.ok && !fileRes.missingTable) {
            throw new Error("Produk tersimpan, tetapi gagal mengamankan tautan file: " + fileRes.error.message);
        }
    }

    await fetchProductsFromSupabase();
    return mapDbProduct(data);
}

async function updateProductInSupabase(productId, payload, photoItems, userId) {
    if (!window.sb) throw new Error("Koneksi Supabase belum tersedia.");

    const imageUrls = await uploadProductPhotosToSupabase(photoItems || [], userId);
    if (!imageUrls.length) {
        throw new Error("Wajib memiliki minimal 1 foto produk.");
    }

    const { drive: secretDriveUrl, ...publicPayload } = payload;

    const rowWithImages = {
        ...publicPayload,
        drive: null,
        image: imageUrls[0],
        images: imageUrls
    };

    let { data, error } = await window.sb
        .from("products")
        .update(rowWithImages)
        .eq("id", productId)
        .select(PUBLIC_PRODUCT_COLUMNS)
        .single();

    if (error && /column .*(images|preview_url).* does not exist/i.test(error.message)) {
        const { images, preview_url, ...rowFallback } = rowWithImages;
        const retry = await window.sb
            .from("products")
            .update(rowFallback)
            .eq("id", productId)
            .select(PUBLIC_PRODUCT_COLUMNS.replace("images, ", "").replace("preview_url, ", ""))
            .single();
        data = retry.data;
        error = retry.error;
    }

    if (error && /null value in column "drive"|products_drive_url_chk/i.test(error.message)) {
        const retryLegacy = await window.sb
            .from("products")
            .update({ ...rowWithImages, drive: secretDriveUrl })
            .eq("id", productId)
            .select(PUBLIC_PRODUCT_COLUMNS)
            .single();
        data = retryLegacy.data;
        error = retryLegacy.error;
    }

    if (error) {
        throw new Error(error.message);
    }

    if (secretDriveUrl) {
        const fileRes = await saveSecureProductFileUrl(productId, userId, secretDriveUrl);
        if (!fileRes.ok && !fileRes.missingTable) {
            throw new Error("Produk diperbarui, tetapi gagal menyimpan tautan file aman: " + fileRes.error.message);
        }
    }

    await fetchProductsFromSupabase();
    return mapDbProduct(data);
}

async function deleteProductFromSupabase(productId) {
    if (!window.sb) throw new Error("Koneksi Supabase belum tersedia.");
    const { error } = await window.sb
        .from("products")
        .delete()
        .eq("id", productId);

    if (error) {
        throw new Error(error.message);
    }

    await fetchProductsFromSupabase();
}

/* --------------------------------------------------------------------------
   Product Reviews & Ratings (Supabase — Verified Buyers Only)
   -------------------------------------------------------------------------- */
async function fetchProductReviews(productId) {
    if (!window.sb || !productId) return [];
    const { data, error } = await window.sb
        .from("product_reviews")
        .select("id, product_id, user_id, user_name, rating, comment, created_at, updated_at")
        .eq("product_id", productId)
        .order("created_at", { ascending: false });

    if (error) {
        console.warn("[EbookHub] Gagal memuat ulasan produk:", error.message);
        return [];
    }
    return data || [];
}

async function saveProductReview({ productId, userId, userName, rating, comment }) {
    if (!window.sb) throw new Error("Koneksi Supabase belum tersedia.");
    const cleanRating = Math.min(5, Math.max(1, Math.round(Number(rating || 5))));
    const cleanComment = String(comment || "").trim().slice(0, 1000);

    const { data, error } = await window.sb
        .from("product_reviews")
        .upsert({
            product_id: productId,
            user_id: userId,
            user_name: userName || "Pembeli",
            rating: cleanRating,
            comment: cleanComment,
            updated_at: new Date().toISOString()
        }, { onConflict: "product_id,user_id" })
        .select()
        .single();

    if (error) {
        throw new Error(error.message);
    }

    await fetchProductsFromSupabase();
    return data;
}

async function deleteProductReview(reviewId) {
    if (!window.sb) throw new Error("Koneksi Supabase belum tersedia.");
    const { error } = await window.sb
        .from("product_reviews")
        .delete()
        .eq("id", reviewId);

    if (error) {
        throw new Error(error.message);
    }

    await fetchProductsFromSupabase();
}

function getAllProducts() {
    return PRODUCTS_CACHE;
}

function getUserProducts() {
    return PRODUCTS_CACHE;
}

// Backward compatibility for legacy scripts referencing `ebooks`
const ebooks = PRODUCTS_CACHE;

function formatRupiah(amount) {
    return "Rp " + Number(amount || 0).toLocaleString("id-ID");
}

function getDiscountPercent(price, originalPrice) {
    if (!originalPrice || originalPrice <= price) return 0;
    return Math.round(((originalPrice - price) / originalPrice) * 100);
}

// Perhitungan Biaya Layanan Midtrans (dibebankan ke pembeli — sudah mencakup MDR + PPN 11%)
function calculateMidtransFee(subtotal, paymentMethod) {
    const amount = Number(subtotal || 0);
    if (amount <= 0) return 0;
    const method = String(paymentMethod || "QRIS");
    if (method === "QRIS") {
        // Midtrans QRIS: 0.7% + PPN 11% (~0.78%) -> dibulatkan 1% (min Rp 500)
        return Math.max(500, Math.ceil((amount * 0.01) / 100) * 100);
    }
    if (method === "GoPay" || method === "ShopeePay") {
        // Midtrans GoPay / ShopeePay: 2% + PPN 11% (~2.22%) -> 2.5%
        return Math.ceil((amount * 0.025) / 100) * 100;
    }
    if (method === "Transfer Bank VA") {
        // Midtrans Virtual Account: Rp 4.000 + PPN 11% (Rp 4.440) -> Rp 4.500 flat
        return 4500;
    }
    return Math.max(500, Math.ceil((amount * 0.01) / 100) * 100);
}

/* --------------------------------------------------------------------------
   Coupons Validation & Public Seller Store Profile (Supabase RPC)
   -------------------------------------------------------------------------- */
async function validateCouponInSupabase(code, subtotal) {
    if (!window.sb) throw new Error("Koneksi Supabase belum tersedia.");
    const { data, error } = await window.sb.rpc("validate_coupon", {
        p_code: String(code || "").trim().toUpperCase(),
        p_subtotal: Math.round(Number(subtotal || 0))
    });
    if (error) {
        throw new Error(error.message);
    }
    return data || { valid: false, message: "Gagal memvalidasi kode promo." };
}

async function fetchPublicSellerProfile(sellerId) {
    if (!window.sb || !sellerId) return null;
    const { data, error } = await window.sb.rpc("get_public_seller_profile", {
        p_seller_id: sellerId
    });
    if (error) {
        console.warn("[EbookHub] Gagal memuat profil toko publik:", error.message);
        return null;
    }
    return data || null;
}

window.calculateMidtransFee = calculateMidtransFee;
window.validateCouponInSupabase = validateCouponInSupabase;
window.fetchPublicSellerProfile = fetchPublicSellerProfile;

/* --------------------------------------------------------------------------
   SEO Clean Product Share URLs (tanpa .html: /produk/nama-produk-bersih/)
   -------------------------------------------------------------------------- */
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

function getProductSeoPath(product, allProducts = PRODUCTS_CACHE) {
    if (!product) return "/";
    let prodSlug = slugifySeo(product.title || product.slug || "produk", 60) || "produk";

    if (Array.isArray(allProducts) && allProducts.length > 1) {
        const hasCollision = allProducts.some(other => {
            if (!other || String(other.id) === String(product.id)) return false;
            const oProd = slugifySeo(other.title || other.slug || "produk", 60) || "produk";
            return oProd === prodSlug;
        });
        if (hasCollision) {
            const suffix = String(product.id || "").replace(/[^a-z0-9]/gi, "").slice(0, 4).toLowerCase();
            if (suffix) prodSlug = `${prodSlug}-${suffix}`;
        }
    }

    return `/produk/${prodSlug}/`;
}

function getProductShareUrl(product, allProducts = PRODUCTS_CACHE) {
    const origin = (typeof window !== "undefined" && window.location && /^https?:\/\//i.test(window.location.origin))
        ? window.location.origin
        : "https://ebookhub.my.id";
    return `${origin}${getProductSeoPath(product, allProducts)}`;
}

function findProductBySeoPath(rawPath, allProducts = PRODUCTS_CACHE) {
    if (!rawPath || !Array.isArray(allProducts) || !allProducts.length) return null;
    const clean = String(rawPath).trim().replace(/^\/+|\/+$/g, "").toLowerCase();
    if (!clean) return null;

    const normalizedSlash = `/${clean}/`;
    const exact = allProducts.find(p => getProductSeoPath(p, allProducts) === normalizedSlash);
    if (exact) return exact;

    const parts = clean.split("/").filter(Boolean);
    if (parts.length === 2 && parts[0] === "produk") {
        const reqProd = parts[1];
        const byProd = allProducts.find(p => {
            const fullTitleSlug = slugifySeo(p.title || "", 120);
            const rawSlug = String(p.slug || "").toLowerCase();
            return slugifySeo(p.title || "", 60) === reqProd || fullTitleSlug === reqProd || rawSlug === reqProd;
        });
        if (byProd) return byProd;
    }

    if (parts.length === 2) {
        const [reqStore, reqProd] = parts;
        const byStorePrefix = allProducts.find(p => {
            const s = slugifySeo(p.seller || "toko", 24) || "toko";
            if (s !== reqStore) return false;
            const fullTitleSlug = slugifySeo(p.title || "", 120);
            const rawSlug = String(p.slug || "").toLowerCase();
            return fullTitleSlug === reqProd || fullTitleSlug.startsWith(reqProd) || rawSlug === reqProd || rawSlug.startsWith(reqProd);
        });
        if (byStorePrefix) return byStorePrefix;
    }

    const lastSeg = parts[parts.length - 1];
    return allProducts.find(p =>
        String(p.slug || "").toLowerCase() === lastSeg ||
        String(p.id || "").toLowerCase() === lastSeg
    ) || null;
}

async function copyTextToClipboard(text) {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
        await navigator.clipboard.writeText(text);
        return true;
    }
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(ta);
    return ok;
}

async function shareProductLink(product) {
    if (!product) return;
    const url = getProductShareUrl(product);
    const title = `${product.title} — ${product.seller || "EbookHub"}`;
    const text = `Lihat "${product.title}" dari ${product.seller || "EbookHub"} di EbookHub:`;

    if (navigator.share) {
        try {
            await navigator.share({ title, text, url });
            return;
        } catch (err) {
            if (err && err.name === "AbortError") return;
        }
    }

    try {
        await copyTextToClipboard(url);
        window.EbookHubAuth?.showToast("Link SEO produk berhasil disalin!", "success");
    } catch (_) {
        prompt("Salin link produk berikut:", url);
    }
}

window.slugifySeo = slugifySeo;
window.getProductSeoPath = getProductSeoPath;
window.getProductShareUrl = getProductShareUrl;
window.findProductBySeoPath = findProductBySeoPath;
window.shareProductLink = shareProductLink;

window.fetchProductsFromSupabase = fetchProductsFromSupabase;
window.createProductInSupabase = createProductInSupabase;
window.updateProductInSupabase = updateProductInSupabase;
window.deleteProductFromSupabase = deleteProductFromSupabase;
window.getSecureProductFileUrl = getSecureProductFileUrl;
window.openSecureProductFile = openSecureProductFile;
window.fetchProductReviews = fetchProductReviews;
window.saveProductReview = saveProductReview;
window.deleteProductReview = deleteProductReview;

document.addEventListener("DOMContentLoaded", () => {
    fetchProductsFromSupabase();
});
