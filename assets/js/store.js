/* ==========================================================================
   EbookHub Marketplace — Halaman Toko Publik Penjual (store.html)
   ========================================================================== */

(function () {
    const CART_KEY = "ebookhub_cart_v2";
    const params = new URLSearchParams(window.location.search);
    const sellerId = (params.get("seller") || "").trim();

    const STORE_PER_PAGE = 12;
    let publicProfile = null;
    let storeSearch = "";
    let storeCategory = "Semua";
    let storeSort = "newest";
    let storeVisibleCount = STORE_PER_PAGE;

    function esc(str) {
        return window.EbookHubAuth?.escapeHtml
            ? window.EbookHubAuth.escapeHtml(str)
            : String(str || "");
    }

    function safeUrl(url, allowRelative = false) {
        return window.EbookHubAuth?.sanitizeUrl
            ? window.EbookHubAuth.sanitizeUrl(url, allowRelative)
            : String(url || "#");
    }

    function fmt(amount) {
        return typeof formatRupiah === "function"
            ? formatRupiah(amount)
            : "Rp " + Number(amount || 0).toLocaleString("id-ID");
    }

    function addToCartAndGo(product) {
        if (!product) return;
        let cart = [];
        try {
            cart = JSON.parse(localStorage.getItem(CART_KEY) || "[]");
        } catch {
            cart = [];
        }
        if (!cart.some(i => String(i.id) === String(product.id))) {
            cart.push({
                id: product.id,
                title: product.title,
                price: product.price,
                image: product.image,
                type: product.type || product.format
            });
            localStorage.setItem(CART_KEY, JSON.stringify(cart));
        }
        window.EbookHubAuth?.showToast(`"${product.shortTitle || product.title}" masuk ke keranjang.`, "success");
    }

    function renderStore() {
        const root = document.getElementById("publicStoreRoot");
        if (!root) return;

        if (!sellerId) {
            root.innerHTML = `
                <div class="seller-empty-products" style="background:var(--surface);border:1px solid var(--border);border-radius:var(--r-lg);">
                    <h3>Toko tidak ditemukan</h3>
                    <p>Parameter penjual tidak valid. Kembali ke katalog untuk menjelajahi produk digital.</p>
                    <a href="index.html#katalog" class="btn btn-primary btn-sm">Kembali ke Katalog</a>
                </div>
            `;
            return;
        }

        const allProducts = typeof getAllProducts === "function" ? getAllProducts() : [];
        const sellerProducts = allProducts.filter(p => String(p.sellerId) === String(sellerId));

        if (!publicProfile && !sellerProducts.length) {
            root.innerHTML = `
                <div class="seller-empty-products" style="background:var(--surface);border:1px solid var(--border);border-radius:var(--r-lg);">
                    <h3>Toko belum tersedia</h3>
                    <p>Penjual ini belum memiliki produk aktif atau tautan toko tidak ditemukan.</p>
                    <a href="index.html#katalog" class="btn btn-primary btn-sm">Jelajahi Katalog</a>
                </div>
            `;
            return;
        }

        const storeName = publicProfile?.store_name || sellerProducts[0]?.seller || "Kreator EbookHub";
        const isVerified = publicProfile ? publicProfile.seller_status === "verified" : true;
        const category = publicProfile?.store_category || sellerProducts[0]?.category || "Produk Digital";
        const portfolio = publicProfile?.portfolio || "";
        const joinedDate = publicProfile?.created_at
            ? new Date(publicProfile.created_at).toLocaleDateString("id-ID", { month: "long", year: "numeric" })
            : "";

        document.title = `${storeName} — Toko Kreator | EbookHub`;

        const verSvg = window.EbookHubAuth?.VERIFIED_ICON_SVG || "";
        const totalSales = sellerProducts.reduce((sum, p) => sum + Number(p.sales || 0), 0);
        const avgRating = sellerProducts.length
            ? (sellerProducts.reduce((sum, p) => sum + Number(p.rating || 5), 0) / sellerProducts.length).toFixed(1)
            : "5.0";

        const storeCategories = ["Semua", ...Array.from(new Set(sellerProducts.map(p => p.category).filter(Boolean)))];
        if (!storeCategories.includes(storeCategory)) storeCategory = "Semua";

        let filtered = [...sellerProducts];
        if (storeCategory !== "Semua") {
            filtered = filtered.filter(p => p.category === storeCategory);
        }
        if (storeSearch.trim()) {
            const q = storeSearch.trim().toLowerCase();
            filtered = filtered.filter(p =>
                (p.title || "").toLowerCase().includes(q) ||
                (p.category || "").toLowerCase().includes(q) ||
                (p.description || "").toLowerCase().includes(q)
            );
        }
        if (storeSort === "bestseller") filtered.sort((a, b) => (b.sales || 0) - (a.sales || 0));
        else if (storeSort === "price-asc") filtered.sort((a, b) => (a.price || 0) - (b.price || 0));
        else if (storeSort === "price-desc") filtered.sort((a, b) => (b.price || 0) - (a.price || 0));
        else if (storeSort === "rating") filtered.sort((a, b) => (b.rating || 0) - (a.rating || 0));

        const visibleProducts = filtered.slice(0, storeVisibleCount);
        const remainingProducts = Math.max(0, filtered.length - visibleProducts.length);

        const wishIds = window.EbookHubAuth?.getWishlistIds ? window.EbookHubAuth.getWishlistIds() : new Set();
        const ownedIds = window.EbookHubAuth?.getOwnedProductIds ? window.EbookHubAuth.getOwnedProductIds() : new Set();

        root.innerHTML = `
            <section class="seller-profile-card has-banner">
                <div class="store-banner-strip" aria-hidden="true"></div>
                <div class="seller-profile-inner">
                    <div class="seller-profile-top">
                        <div class="seller-identity">
                            ${window.EbookHubAuth?.renderSellerAvatarHtml
                                ? window.EbookHubAuth.renderSellerAvatarHtml(publicProfile?.avatar_url, storeName)
                                : `<div class="seller-avatar-lg" aria-hidden="true">${esc(storeName.charAt(0).toUpperCase())}</div>`}
                            <div class="seller-identity-text">
                                <div class="seller-title-row">
                                    <h1>${esc(storeName)}</h1>
                                    ${isVerified ? `<span class="badge-status badge-verified">${verSvg} Penjual Terverifikasi</span>` : ""}
                                </div>
                                <div class="seller-meta-chips" style="margin-top:6px;">
                                    <span>Kategori: <strong>${esc(category)}</strong></span>
                                    ${joinedDate ? `<span>Bergabung ${esc(joinedDate)}</span>` : ""}
                                    ${portfolio ? `<a href="${esc(safeUrl(portfolio))}" target="_blank" rel="noopener noreferrer" class="seller-portfolio-link">Portofolio &#8599;</a>` : ""}
                                </div>
                            </div>
                        </div>
                        <div class="seller-profile-actions">
                            <button type="button" class="btn btn-primary btn-sm" id="storeShareBtn">Bagikan Toko</button>
                            <a href="index.html#katalog" class="btn btn-secondary btn-sm">&larr; Semua Katalog</a>
                        </div>
                    </div>

                    <div class="seller-kpi-grid seller-kpi-grid-3">
                        <div class="seller-kpi-card">
                            <span>Produk Aktif</span>
                            <strong>${sellerProducts.length}</strong>
                        </div>
                        <div class="seller-kpi-card">
                            <span>Total Terjual</span>
                            <strong>${totalSales.toLocaleString("id-ID")}</strong>
                        </div>
                        <div class="seller-kpi-card">
                            <span>Rata-rata Rating</span>
                            <strong>&#9733; ${avgRating}</strong>
                        </div>
                    </div>
                </div>
            </section>

            <section class="seller-products-panel">
                <div class="seller-products-header">
                    <div>
                        <span class="section-kicker">Etalase Kreator</span>
                        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                            <h2>Produk dari ${esc(storeName)}</h2>
                            <span class="seller-count-pill">${filtered.length} produk</span>
                        </div>
                    </div>
                    <div class="seller-products-toolbar">
                        <div class="catalog-search-inline">
                            <input type="search" id="storeSearchInput" placeholder="Cari di toko ini..." value="${esc(storeSearch)}">
                        </div>
                        <select id="storeSortSelect" class="sort-select" aria-label="Urutkan produk">
                            <option value="newest">Terbaru</option>
                            <option value="bestseller">Terlaris</option>
                            <option value="price-asc">Harga Terendah</option>
                            <option value="price-desc">Harga Tertinggi</option>
                            <option value="rating">Rating Tertinggi</option>
                        </select>
                    </div>
                </div>

                ${storeCategories.length > 2 ? `
                    <div class="store-cat-pills" role="tablist" aria-label="Filter kategori toko">
                        ${storeCategories.map(cat => `
                            <button type="button" class="store-cat-pill ${storeCategory === cat ? "active" : ""}" data-store-cat="${esc(cat)}">${esc(cat)}</button>
                        `).join("")}
                    </div>
                ` : ""}

                ${!visibleProducts.length
                    ? `<div class="seller-empty-products"><p>Tidak ada produk yang cocok.</p></div>`
                    : `<div class="product-grid" style="display:grid;">
                        ${visibleProducts.map(p => {
                            const disc = typeof getDiscountPercent === "function" ? getDiscountPercent(p.price, p.originalPrice) : 0;
                            const isOwned = ownedIds.has(String(p.id));
                            const isWished = wishIds.has(String(p.id));
                            const seoHref = typeof window.getProductSeoPath === "function" ? window.getProductSeoPath(p) : "index.html#katalog";
                            return `
                            <article class="product-card">
                                <div class="product-thumb">
                                    <a href="${esc(seoHref)}" style="display:block;width:100%;height:100%;">
                                        <img src="${esc(safeUrl(p.image, true))}" alt="${esc(p.title)}" width="400" height="400" loading="lazy" decoding="async">
                                    </a>
                                    <div class="product-badges">
                                        <span class="badge-cat">${esc(p.category)}</span>
                                        ${isOwned ? `<span class="badge-community">Dimiliki</span>` : (disc > 0 ? `<span class="badge-discount">-${disc}%</span>` : "")}
                                    </div>
                                    <button type="button" class="wishlist-fab ${isWished ? "active" : ""}" data-store-wish="${p.id}" aria-label="Wishlist">
                                        <svg width="15" height="15" viewBox="0 0 24 24" fill="${isWished ? "currentColor" : "none"}" stroke="currentColor" stroke-width="2" aria-hidden="true">
                                            <path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"></path>
                                        </svg>
                                    </button>
                                </div>
                                <div class="product-body">
                                    <h3 class="product-title"><a href="${esc(seoHref)}" style="color:inherit;text-decoration:none;">${esc(p.title)}</a></h3>
                                    <div class="product-meta">
                                        <span class="product-rating"><span>&#9733;</span> ${Number(p.rating || 5).toFixed(1)}</span>
                                        <span>${Number(p.sales || 0).toLocaleString("id-ID")} terjual</span>
                                    </div>
                                    <div class="product-price-row">
                                        <span class="price-now">${fmt(p.price)}</span>
                                        ${p.originalPrice > p.price ? `<span class="price-old">${fmt(p.originalPrice)}</span>` : ""}
                                    </div>
                                    <div class="product-actions">
                                        ${isOwned
                                            ? `<button type="button" class="btn btn-primary btn-sm" data-store-access="${p.id}">Akses File</button>`
                                            : `<button type="button" class="btn btn-primary btn-sm" data-store-cart="${p.id}">+ Keranjang</button>`
                                        }
                                        <button type="button" class="btn btn-secondary btn-sm" data-store-share="${p.id}" title="Bagikan Link Produk">Bagikan</button>
                                    </div>
                                </div>
                            </article>
                            `;
                        }).join("")}
                    </div>
                    ${remainingProducts > 0 ? `
                        <div class="load-more-wrap">
                            <span class="load-more-meta">Menampilkan <strong>${visibleProducts.length}</strong> dari <strong>${filtered.length}</strong> produk</span>
                            <button type="button" class="btn btn-secondary" id="storeLoadMoreBtn">Muat Lebih Banyak (+${Math.min(STORE_PER_PAGE, remainingProducts)})</button>
                        </div>
                    ` : ""}`
                }
            </section>
        `;

        const sortEl = root.querySelector("#storeSortSelect");
        if (sortEl) sortEl.value = storeSort;

        root.querySelector("#storeShareBtn")?.addEventListener("click", async () => {
            const shareUrl = window.location.href;
            const shareTitle = `${storeName} — Toko Kreator | EbookHub`;
            if (navigator.share) {
                try {
                    await navigator.share({ title: shareTitle, text: `Lihat produk digital dari ${storeName} di EbookHub:`, url: shareUrl });
                    return;
                } catch (err) {
                    if (err && err.name === "AbortError") return;
                }
            }
            try {
                await navigator.clipboard.writeText(shareUrl);
                window.EbookHubAuth?.showToast("Link toko berhasil disalin!", "success");
            } catch (_) {
                prompt("Salin link toko:", shareUrl);
            }
        });

        root.querySelectorAll("[data-store-cat]").forEach(btn => {
            btn.addEventListener("click", () => {
                storeCategory = btn.dataset.storeCat || "Semua";
                storeVisibleCount = STORE_PER_PAGE;
                renderStore();
            });
        });

        root.querySelector("#storeLoadMoreBtn")?.addEventListener("click", () => {
            storeVisibleCount += STORE_PER_PAGE;
            renderStore();
        });

        root.querySelector("#storeSearchInput")?.addEventListener("input", e => {
            const pos = e.target.selectionStart;
            storeSearch = e.target.value;
            storeVisibleCount = STORE_PER_PAGE;
            renderStore();
            const nextInput = root.querySelector("#storeSearchInput");
            if (nextInput) {
                nextInput.focus();
                if (typeof pos === "number") nextInput.setSelectionRange(pos, pos);
            }
        });
        sortEl?.addEventListener("change", e => {
            storeSort = e.target.value;
            storeVisibleCount = STORE_PER_PAGE;
            renderStore();
        });
        root.querySelectorAll("[data-store-wish]").forEach(btn => {
            btn.addEventListener("click", async () => {
                await window.EbookHubAuth?.toggleWishlist(btn.dataset.storeWish);
                renderStore();
            });
        });
        root.querySelectorAll("[data-store-cart]").forEach(btn => {
            btn.addEventListener("click", () => {
                const prod = sellerProducts.find(p => String(p.id) === String(btn.dataset.storeCart));
                addToCartAndGo(prod);
            });
        });
        root.querySelectorAll("[data-store-share]").forEach(btn => {
            btn.addEventListener("click", () => {
                const prod = sellerProducts.find(p => String(p.id) === String(btn.dataset.storeShare));
                if (prod && typeof window.shareProductLink === "function") {
                    window.shareProductLink(prod);
                }
            });
        });
        root.querySelectorAll("[data-store-access]").forEach(btn => {
            btn.addEventListener("click", () => {
                if (typeof window.openSecureProductFile === "function") {
                    window.openSecureProductFile(btn.dataset.storeAccess);
                }
            });
        });
    }

    document.addEventListener("DOMContentLoaded", async () => {
        const mobileDrawer = document.getElementById("mobileDrawer");
        document.getElementById("openMobileMenu")?.addEventListener("click", () => mobileDrawer?.classList.add("open"));
        document.getElementById("closeMobileMenu")?.addEventListener("click", () => mobileDrawer?.classList.remove("open"));
        document.getElementById("closeMobileBackdrop")?.addEventListener("click", () => mobileDrawer?.classList.remove("open"));

        if (sellerId && typeof window.fetchPublicSellerProfile === "function") {
            publicProfile = await window.fetchPublicSellerProfile(sellerId);
        }
        renderStore();
        window.addEventListener("ebookhub:productschange", renderStore);
        window.addEventListener("ebookhub:authchange", renderStore);
        window.addEventListener("ebookhub:wishlistchange", renderStore);
    });
})();
