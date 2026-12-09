/* ==========================================================================
   EbookHub Marketplace — Katalog Produk Digital (Supabase)
   ========================================================================== */

let PRODUCTS_CACHE = [];
let PRODUCTS_LOADED = false;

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
        drive: row.drive,
        published: row.published || (row.created_at || "").slice(0, 10),
        description: row.description
    };
}

async function fetchProductsFromSupabase() {
    if (!window.sb) return PRODUCTS_CACHE;
    const { data, error } = await window.sb
        .from("products")
        .select("*")
        .order("created_at", { ascending: false });

    if (error) {
        console.warn("[EbookHub] Gagal memuat produk dari Supabase:", error.message);
        return PRODUCTS_CACHE;
    }

    PRODUCTS_CACHE = (data || []).map(mapDbProduct);
    PRODUCTS_LOADED = true;
    window.dispatchEvent(new CustomEvent("ebookhub:productschange", { detail: PRODUCTS_CACHE }));
    return PRODUCTS_CACHE;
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
    const optimized = await compressImageToSquareWebp(file, 800, 0.84);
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

    const rowWithImages = {
        ...payload,
        image: imageUrls[0],
        images: imageUrls
    };

    let { data, error } = await window.sb
        .from("products")
        .insert(rowWithImages)
        .select()
        .single();

    // Fallback jika kolom `images` belum ditambahkan ke tabel products
    if (error && /column .*images.* does not exist/i.test(error.message)) {
        const { images, ...rowFallback } = rowWithImages;
        const retry = await window.sb
            .from("products")
            .insert(rowFallback)
            .select()
            .single();
        data = retry.data;
        error = retry.error;
    }

    if (error) {
        throw new Error(error.message);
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

    const rowWithImages = {
        ...payload,
        image: imageUrls[0],
        images: imageUrls
    };

    let { data, error } = await window.sb
        .from("products")
        .update(rowWithImages)
        .eq("id", productId)
        .select()
        .single();

    if (error && /column .*images.* does not exist/i.test(error.message)) {
        const { images, ...rowFallback } = rowWithImages;
        const retry = await window.sb
            .from("products")
            .update(rowFallback)
            .eq("id", productId)
            .select()
            .single();
        data = retry.data;
        error = retry.error;
    }

    if (error) {
        throw new Error(error.message);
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

window.calculateMidtransFee = calculateMidtransFee;

window.fetchProductsFromSupabase = fetchProductsFromSupabase;
window.createProductInSupabase = createProductInSupabase;
window.updateProductInSupabase = updateProductInSupabase;
window.deleteProductFromSupabase = deleteProductFromSupabase;

document.addEventListener("DOMContentLoaded", () => {
    fetchProductsFromSupabase();
});
