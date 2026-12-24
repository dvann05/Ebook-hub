/* ==========================================================================
   EbookHub Marketplace — Catalog, Cart, Checkout, Verified Selling
   ========================================================================== */

(function () {
    const CART_KEY = "ebookhub_cart_v2";
    const PER_PAGE = 12;

    const CATALOG_SHELVES = [
        { key: "Populer", title: "Populer" },
        { key: "Bisnis", title: "Bisnis" },
        { key: "Produktivitas", title: "Produktivitas" },
        { key: "Worksheet", title: "Worksheet" },
        { key: "Template Desain", title: "Template Desain" },
        { key: "E-Course", title: "E-Course" },
        { key: "Programming & AI", title: "Programming & AI" }
    ];

    let state = {
        category: "Semua",
        search: "",
        sort: "newest",
        page: 1,
        paymentMethod: "OmQris",
        appliedCoupon: null // { code, discount_amount, discount_type, discount_value }
    };

    // Daftar foto produk saat ini di form jual/edit: [{ url, file, preview }]
    const MIN_PRODUCT_PHOTOS = 1;
    const MAX_PRODUCT_PHOTOS = 3;
    let sellPhotoList = [];

    function renderSellPhotosGrid() {
        const grid = document.getElementById("sellPhotosGrid");
        const fileInput = document.getElementById("sellPhotosInput");
        if (!grid) return;

        const esc = window.EbookHubAuth?.escapeHtml || (s => s);
        const safeUrl = window.EbookHubAuth?.sanitizeUrl || (u => u);
        let html = sellPhotoList.map((item, idx) => `
            <div class="photo-slot filled">
                <img src="${esc(safeUrl(item.preview || item.url, true))}" alt="Foto produk ${idx + 1}">
                ${idx === 0 ? `<span class="photo-slot-badge">Utama</span>` : `<span class="photo-slot-badge">Foto ${idx + 1}</span>`}
                <button type="button" class="photo-slot-remove" data-remove-photo="${idx}" aria-label="Hapus foto">&times;</button>
            </div>
        `).join("");

        for (let i = sellPhotoList.length; i < MAX_PRODUCT_PHOTOS; i++) {
            const isNext = i === sellPhotoList.length;
            html += isNext
                ? `<button type="button" class="photo-slot photo-slot-add" id="addPhotoSlotBtn">
                        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
                            <line x1="12" y1="5" x2="12" y2="19"></line>
                            <line x1="5" y1="12" x2="19" y2="12"></line>
                        </svg>
                        <span>Tambah Foto (${sellPhotoList.length}/${MAX_PRODUCT_PHOTOS})</span>
                   </button>`
                : `<div class="photo-slot"><span>Slot ${i + 1}</span></div>`;
        }

        grid.innerHTML = html;

        grid.querySelector("#addPhotoSlotBtn")?.addEventListener("click", () => {
            fileInput?.click();
        });

        grid.querySelectorAll("[data-remove-photo]").forEach(btn => {
            btn.addEventListener("click", () => {
                const idx = Number(btn.dataset.removePhoto);
                const removed = sellPhotoList.splice(idx, 1)[0];
                if (removed?.preview && removed.preview.startsWith("blob:")) {
                    URL.revokeObjectURL(removed.preview);
                }
                renderSellPhotosGrid();
            });
        });
    }

    /* ----------------------------------------------------------------------
       Cart Storage Helpers
    ---------------------------------------------------------------------- */
    function getCart() {
        try {
            return JSON.parse(localStorage.getItem(CART_KEY) || "[]");
        } catch {
            return [];
        }
    }

    function saveCart(cart) {
        localStorage.setItem(CART_KEY, JSON.stringify(cart));
        updateCartBadge();
    }

    function updateCartBadge() {
        const badge = document.getElementById("cartBadge");
        if (!badge) return;
        const prev = Number(badge.textContent || "0");
        const count = getCart().length;
        badge.textContent = count;
        badge.classList.toggle("empty", count === 0);
        if (count > 0 && count !== prev) {
            badge.classList.remove("pop");
            void badge.offsetWidth;
            badge.classList.add("pop");
        }
    }

    function addToCart(productId, openDrawer = false) {
        const product = getAllProducts().find(p => String(p.id) === String(productId));
        if (!product) return;

        const user = window.EbookHubAuth?.getCurrentUser();
        if (user && (product.sellerId === user.id || (product.sellerEmail && product.sellerEmail.toLowerCase() === user.email.toLowerCase()))) {
            window.EbookHubAuth?.showToast("Ini adalah produk dari toko Anda sendiri.", "info");
            return;
        }
        if (user && window.EbookHubAuth?.getOwnedProductIds().has(String(product.id))) {
            window.EbookHubAuth?.showToast("Produk ini sudah Anda miliki. Buka di menu Pembelian.", "info");
            window.EbookHubAuth?.openAccountModal("orders");
            return;
        }

        const cart = getCart();
        if (cart.some(item => String(item.id) === String(product.id))) {
            window.EbookHubAuth?.showToast("Produk sudah ada di keranjang.", "info");
            if (openDrawer) openCartDrawer();
            return;
        }

        cart.push({
            id: product.id,
            title: product.title,
            price: product.price,
            image: product.image,
            type: product.type || product.format
        });
        saveCart(cart);
        window.EbookHubAuth?.showToast(`"${product.shortTitle || product.title}" ditambahkan ke keranjang.`, "success");
        if (openDrawer) openCartDrawer();
    }

    function removeFromCart(productId) {
        const cart = getCart().filter(item => String(item.id) !== String(productId));
        saveCart(cart);
        renderCartDrawer();
    }

    /* ----------------------------------------------------------------------
       Catalog Rendering
    ---------------------------------------------------------------------- */
    function getProductsForCategory(all, catKey) {
        if (catKey === "Semua") return [...all];
        if (catKey === "Populer") {
            return [...all].sort((a, b) => (b.sales || 0) - (a.sales || 0) || (b.rating || 0) - (a.rating || 0));
        }
        return all.filter(p => (p.category || "").toLowerCase() === catKey.toLowerCase());
    }

    function getFilteredProducts() {
        let list = getProductsForCategory(getAllProducts(), state.category);

        if (state.search.trim()) {
            const q = state.search.trim().toLowerCase();
            list = list.filter(p =>
                (p.title || "").toLowerCase().includes(q) ||
                (p.category || "").toLowerCase().includes(q) ||
                (p.type || "").toLowerCase().includes(q) ||
                (p.description || "").toLowerCase().includes(q) ||
                (p.seller || "").toLowerCase().includes(q)
            );
        }

        if (state.sort === "bestseller") {
            list.sort((a, b) => (b.sales || 0) - (a.sales || 0));
        } else if (state.sort === "price-asc") {
            list.sort((a, b) => (a.price || 0) - (b.price || 0));
        } else if (state.sort === "price-desc") {
            list.sort((a, b) => (b.price || 0) - (a.price || 0));
        } else if (state.sort === "rating") {
            list.sort((a, b) => (b.rating || 0) - (a.rating || 0));
        }

        return list;
    }

    function buildProductCardHtml(p, ctx) {
        const { esc, verSvg, user, ownedIds, wishlistIds } = ctx;
        const disc = getDiscountPercent(p.price, p.originalPrice);
        const isOwnProduct = user && (p.sellerId === user.id || (p.sellerEmail && p.sellerEmail.toLowerCase() === user.email.toLowerCase()));
        const isOwned = ownedIds.has(String(p.id));
        const isWished = wishlistIds && wishlistIds.has(String(p.id));
        const ownedLink = isOwned ? window.EbookHubAuth?.getOwnedProductLink(p.id) : null;
        const isSellerVerified = p.sellerVerified !== false;
        const storeHref = p.sellerId ? `/store.html?seller=${encodeURIComponent(p.sellerId)}` : "";

        const safeUrl = window.EbookHubAuth?.sanitizeUrl || (u => u);
        let actionHtml = "";
        if (isOwnProduct) {
            actionHtml = `
                <button type="button" class="btn btn-secondary btn-sm" data-edit-own="${p.id}">Edit</button>
            `;
        } else if (isOwned) {
            actionHtml = `
                <button type="button" class="btn btn-primary btn-sm" data-access-file="${p.id}" data-fallback-url="${esc(ownedLink || "")}">Akses File</button>
            `;
        } else {
            actionHtml = `
                <button type="button" class="btn btn-primary btn-sm" data-buy-now="${p.id}">Beli</button>
                <button type="button" class="btn-cart-icon" data-add-cart="${p.id}" title="Tambah ke Keranjang" aria-label="Tambah ke Keranjang">
                    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
                        <circle cx="9" cy="21" r="1"></circle>
                        <circle cx="20" cy="21" r="1"></circle>
                        <path d="M1 1h4l2.68 13.39a2 2 0 0 0 2 1.61h9.72a2 2 0 0 0 2-1.61L23 6H6"></path>
                    </svg>
                </button>
            `;
        }

        return `
        <article class="product-card">
            <div class="product-thumb" data-open-detail="${p.id}">
                <img src="${esc(safeUrl(p.image, true))}" alt="${esc(p.title)}" width="400" height="400" loading="lazy" decoding="async">
                <div class="product-badges">
                    <span class="badge-cat">${esc(p.category)}</span>
                    ${isOwned
                        ? `<span class="badge-community">Dimiliki</span>`
                        : (disc > 0 ? `<span class="badge-discount">-${disc}%</span>` : "")}
                </div>
                ${!isOwnProduct ? `
                    <button type="button" class="wishlist-fab ${isWished ? "active" : ""}" data-toggle-wishlist="${p.id}" aria-label="${isWished ? "Hapus dari Wishlist" : "Simpan ke Wishlist"}" title="${isWished ? "Hapus dari Wishlist" : "Simpan ke Wishlist"}">
                        <svg width="15" height="15" viewBox="0 0 24 24" fill="${isWished ? "currentColor" : "none"}" stroke="currentColor" stroke-width="2" aria-hidden="true">
                            <path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"></path>
                        </svg>
                    </button>
                ` : ""}
            </div>
            <div class="product-body">
                <div class="product-type">
                    ${storeHref
                        ? `<a href="${storeHref}" class="seller-chip seller-chip-link" title="Lihat toko ${esc(p.seller || "EbookHub")}">
                               <span>${esc(p.seller || "EbookHub")}</span>
                               ${isSellerVerified ? verSvg : ""}
                           </a>`
                        : `<span class="seller-chip" title="${isSellerVerified ? "Penjual Terverifikasi" : "Penjual"}">
                               <span>${esc(p.seller || "EbookHub")}</span>
                               ${isSellerVerified ? verSvg : ""}
                           </span>`
                    }
                </div>
                <h3 class="product-title" data-open-detail="${p.id}">${esc(p.title)}</h3>
                <div class="product-meta">
                    <span class="product-rating"><span>&#9733;</span> ${Number(p.rating || 5).toFixed(1)}</span>
                    <span>${Number(p.sales || 0).toLocaleString("id-ID")} terjual</span>
                </div>
                <div class="product-price-row">
                    <span class="price-now">${formatRupiah(p.price)}</span>
                    ${p.originalPrice > p.price ? `<span class="price-old">${formatRupiah(p.originalPrice)}</span>` : ""}
                </div>
                <div class="product-actions">
                    ${actionHtml}
                </div>
            </div>
        </article>
        `;
    }

    function bindProductCardEvents(root) {
        if (!root) return;
        root.querySelectorAll("[data-open-detail]").forEach(el => {
            el.addEventListener("click", () => openProductDetail(el.dataset.openDetail));
        });
        root.querySelectorAll("[data-toggle-wishlist]").forEach(btn => {
            btn.addEventListener("click", async e => {
                e.stopPropagation();
                await window.EbookHubAuth?.toggleWishlist(btn.dataset.toggleWishlist);
            });
        });
        root.querySelectorAll("[data-add-cart]").forEach(btn => {
            btn.addEventListener("click", () => addToCart(btn.dataset.addCart, false));
        });
        root.querySelectorAll("[data-buy-now]").forEach(btn => {
            btn.addEventListener("click", () => addToCart(btn.dataset.buyNow, true));
        });
        root.querySelectorAll("[data-edit-own]").forEach(btn => {
            btn.addEventListener("click", () => openEditProductModal(btn.dataset.editOwn));
        });
        root.querySelectorAll("[data-access-file]").forEach(btn => {
            btn.addEventListener("click", () => {
                if (typeof window.openSecureProductFile === "function") {
                    window.openSecureProductFile(btn.dataset.accessFile, btn.dataset.fallbackUrl || null);
                }
            });
        });
    }

    function selectCategory(catKey, scrollToCatalog = false) {
        state.category = catKey;
        state.page = 1;
        document.querySelectorAll(".cat-pill").forEach(b => b.classList.toggle("active", b.dataset.cat === catKey));
        renderCatalog();
        if (scrollToCatalog) {
            document.getElementById("katalog")?.scrollIntoView({ behavior: "smooth" });
        }
    }

    function renderFeaturedPick() {
        const slot = document.getElementById("heroFeaturedSlot");
        if (!slot) return;
        const all = getAllProducts();
        const esc = window.EbookHubAuth?.escapeHtml || (s => s);
        const verSvg = window.EbookHubAuth?.VERIFIED_ICON_SVG || "";

        if (!all.length) {
            slot.innerHTML = `
                <div class="featured-pick-label">
                    <span>Pendaftaran Kreator Dibuka</span>
                    <span style="color:var(--brand);">Verifikasi Cepat</span>
                </div>
                <h2 style="font-family:var(--font-serif);font-size:1.35rem;line-height:1.25;margin-bottom:8px;">
                    Jadilah penjual pertama di katalog EbookHub.
                </h2>
                <p style="font-size:0.88rem;color:var(--ink-2);line-height:1.6;margin-bottom:16px;">
                    Belum ada produk yang ditayangkan saat ini. Masuk ke akun Anda, selesaikan verifikasi penjual (profil toko, WhatsApp, rekening &amp; OTP), lalu terbitkan e-book, template, atau e-course pertama Anda.
                </p>
                <div style="display:flex;gap:8px;flex-wrap:wrap;padding-top:12px;border-top:1px solid var(--border);">
                    <button type="button" class="btn btn-primary btn-sm" id="featuredStartSellBtn">Mulai Jual Produk</button>
                    <button type="button" class="btn btn-secondary btn-sm" id="featuredVerifyBtn">Ajukan Verifikasi</button>
                </div>
            `;
            slot.querySelector("#featuredStartSellBtn")?.addEventListener("click", openSellModal);
            slot.querySelector("#featuredVerifyBtn")?.addEventListener("click", () => {
                window.EbookHubAuth?.openSellerVerificationModal(() => openSellModal());
            });
            return;
        }

        const p = all[0];
        slot.innerHTML = `
            <div class="featured-pick-label">
                <span>Produk Terbaru</span>
                <span style="color:var(--brand);">${esc(p.type || p.format)}</span>
            </div>
            <div class="featured-pick-main">
                <div class="featured-pick-cover" id="featuredPickCover">
                    <img src="${esc(p.image)}" alt="${esc(p.title)}">
                </div>
                <div class="featured-pick-info">
                    <h2 id="featuredPickTitle">${esc(p.title)}</h2>
                    <div class="seller-chip" style="margin-bottom:8px;">
                        <span>${esc(p.seller || "Kreator")}</span>
                        ${p.sellerVerified !== false ? verSvg : ""}
                    </div>
                    <p>${esc(p.description)}</p>
                    <div style="font-size:0.8rem;color:var(--muted);">${esc(p.category)} · Rating ${Number(p.rating || 5).toFixed(1)}</div>
                </div>
            </div>
            <div class="featured-pick-footer">
                <div>
                    ${p.originalPrice > p.price ? `<span class="price-old">${formatRupiah(p.originalPrice)}</span>` : ""}
                    <span class="price-now">${formatRupiah(p.price)}</span>
                </div>
                <div style="display:flex;gap:8px;">
                    <button type="button" class="btn btn-secondary btn-sm" id="featuredDetailBtn">Detail</button>
                    <button type="button" class="btn btn-primary btn-sm" id="showcaseBuyBtn">Beli</button>
                </div>
            </div>
        `;

        slot.querySelector("#featuredPickCover")?.addEventListener("click", () => openProductDetail(p.id));
        slot.querySelector("#featuredPickTitle")?.addEventListener("click", () => openProductDetail(p.id));
        slot.querySelector("#featuredDetailBtn")?.addEventListener("click", () => openProductDetail(p.id));
        slot.querySelector("#showcaseBuyBtn")?.addEventListener("click", () => addToCart(p.id, true));
    }

    function renderCatalog() {
        const shelvesEl = document.getElementById("catalogShelves");
        const grid = document.getElementById("productGrid");
        const viewBar = document.getElementById("categoryViewBar");
        const countEl = document.getElementById("catalogCount");
        const heroCountEl = document.getElementById("heroProductCount");
        const pagEl = document.getElementById("pagination");
        renderFeaturedPick();
        if (!grid || !shelvesEl) return;

        const all = getAllProducts();
        if (heroCountEl) heroCountEl.textContent = String(all.length);

        const ctx = {
            esc: window.EbookHubAuth?.escapeHtml || (s => s),
            verSvg: window.EbookHubAuth?.VERIFIED_ICON_SVG || "",
            user: window.EbookHubAuth?.getCurrentUser(),
            ownedIds: window.EbookHubAuth?.getOwnedProductIds() || new Set(),
            wishlistIds: window.EbookHubAuth?.getWishlistIds ? window.EbookHubAuth.getWishlistIds() : new Set()
        };

        // Mode 1: Semua Kategori (Horizontal Swipeable Shelves per Kategori + Tombol Lihat Lainnya)
        if (state.category === "Semua" && !state.search.trim()) {
            if (countEl) countEl.textContent = String(all.length);
            shelvesEl.style.display = "flex";
            grid.style.display = "none";
            if (viewBar) viewBar.style.display = "none";
            if (pagEl) pagEl.innerHTML = "";

            shelvesEl.innerHTML = CATALOG_SHELVES.map(shelf => {
                const items = getProductsForCategory(all, shelf.key);
                if (state.sort === "price-asc") items.sort((a, b) => (a.price || 0) - (b.price || 0));
                else if (state.sort === "price-desc") items.sort((a, b) => (b.price || 0) - (a.price || 0));
                else if (state.sort === "rating") items.sort((a, b) => (b.rating || 0) - (a.rating || 0));

                const visibleItems = items.slice(0, 10);
                const presetCat = shelf.key === "Populer" ? "Bisnis" : shelf.key;

                return `
                <section class="category-shelf" aria-label="${ctx.esc(shelf.title)}">
                    <div class="shelf-header">
                        <div class="shelf-title-wrap">
                            <h3 class="shelf-title">${ctx.esc(shelf.title)}</h3>
                            <span class="shelf-count">(${items.length})</span>
                        </div>
                        <button type="button" class="shelf-see-more" data-see-more="${ctx.esc(shelf.key)}">
                            Lihat lainnya &rarr;
                        </button>
                    </div>
                    ${visibleItems.length
                        ? `<div class="shelf-track">${visibleItems.map(p => buildProductCardHtml(p, ctx)).join("")}</div>`
                        : `<div class="shelf-empty-row">
                               <span>Belum ada produk di kategori ${ctx.esc(shelf.title)}.</span>
                               <button type="button" class="btn btn-secondary btn-sm" data-sell-in-cat="${ctx.esc(presetCat)}">Jual di kategori ini</button>
                           </div>`
                    }
                </section>
                `;
            }).join("");

            bindProductCardEvents(shelvesEl);
            shelvesEl.querySelectorAll("[data-see-more]").forEach(btn => {
                btn.addEventListener("click", () => selectCategory(btn.dataset.seeMore, true));
            });
            shelvesEl.querySelectorAll("[data-sell-in-cat]").forEach(btn => {
                btn.addEventListener("click", () => openSellModal(btn.dataset.sellInCat));
            });
            return;
        }

        // Mode 2: Kategori Tertentu atau Hasil Pencarian (Compact 1:1 Grid)
        shelvesEl.style.display = "none";
        grid.style.display = "grid";

        const filtered = getFilteredProducts();
        if (countEl) countEl.textContent = String(filtered.length);

        if (viewBar) {
            viewBar.style.display = "flex";
            const label = state.search.trim()
                ? `Hasil pencarian "${ctx.esc(state.search.trim())}"`
                : `Kategori: ${ctx.esc(state.category)}`;
            viewBar.innerHTML = `
                <strong style="font-family:var(--font-serif);font-size:1.25rem;">${label}</strong>
                <button type="button" class="btn btn-ghost btn-sm" id="backToAllShelvesBtn">&larr; Semua Kategori</button>
            `;
            document.getElementById("backToAllShelvesBtn")?.addEventListener("click", () => {
                state.search = "";
                const inline = document.getElementById("catalogSearchInput");
                const header = document.getElementById("headerSearchInput");
                if (inline) inline.value = "";
                if (header) header.value = "";
                selectCategory("Semua", false);
            });
        }

        const visibleCount = Math.min(filtered.length, Math.max(1, state.page) * PER_PAGE);
        const pageItems = filtered.slice(0, visibleCount);

        if (!pageItems.length) {
            const presetCat = (state.category !== "Semua" && state.category !== "Populer") ? state.category : "Bisnis";
            grid.innerHTML = `
                <div class="empty-state">
                    <h3>${state.search.trim() ? "Produk tidak ditemukan" : `Belum ada produk di kategori ${ctx.esc(state.category)}`}</h3>
                    <p>${state.search.trim()
                        ? "Coba kata kunci lain atau kembali melihat semua kategori."
                        : "Jadilah penjual pertama yang mengunggah produk digital di kategori ini."}</p>
                    <div style="display:flex;gap:8px;justify-content:center;flex-wrap:wrap;">
                        <button type="button" class="btn btn-primary btn-sm" id="emptyStartSellBtn">Mulai Jual Produk</button>
                        <button type="button" class="btn btn-secondary btn-sm" id="resetFilterBtn">Lihat Semua Kategori</button>
                    </div>
                </div>
            `;
            document.getElementById("emptyStartSellBtn")?.addEventListener("click", () => openSellModal(presetCat));
            document.getElementById("resetFilterBtn")?.addEventListener("click", () => {
                state.search = "";
                const inline = document.getElementById("catalogSearchInput");
                const header = document.getElementById("headerSearchInput");
                if (inline) inline.value = "";
                if (header) header.value = "";
                selectCategory("Semua", false);
            });
            if (pagEl) pagEl.innerHTML = "";
            return;
        }

        grid.innerHTML = pageItems.map(p => buildProductCardHtml(p, ctx)).join("");
        grid.querySelectorAll(".product-card").forEach((card, idx) => {
            if (idx < 8) {
                card.classList.add("eh-card-in");
                card.style.animationDelay = `${Math.min(idx * 35, 245)}ms`;
            }
        });
        bindProductCardEvents(grid);

        // Load More (Muat Lebih Banyak)
        if (pagEl) {
            const remaining = filtered.length - pageItems.length;
            if (remaining <= 0) {
                pagEl.innerHTML = "";
            } else {
                const nextBatch = Math.min(PER_PAGE, remaining);
                pagEl.innerHTML = `
                    <div class="load-more-wrap">
                        <span class="load-more-meta">Menampilkan <strong>${pageItems.length}</strong> dari <strong>${filtered.length}</strong> produk</span>
                        <button type="button" class="btn btn-secondary" id="catalogLoadMoreBtn">Muat Lebih Banyak (+${nextBatch})</button>
                    </div>
                `;
                document.getElementById("catalogLoadMoreBtn")?.addEventListener("click", () => {
                    state.page += 1;
                    renderCatalog();
                });
            }
        }
    }

    /* ----------------------------------------------------------------------
       Product Detail Modal
    ---------------------------------------------------------------------- */
    function openProductDetail(productId) {
        const p = getAllProducts().find(item => String(item.id) === String(productId));
        const modal = document.getElementById("detailModal");
        const body = document.getElementById("detailModalBody");
        if (!p || !modal || !body) return;

        const esc = window.EbookHubAuth?.escapeHtml || (s => s);
        const verSvg = window.EbookHubAuth?.VERIFIED_ICON_SVG || "";
        const disc = getDiscountPercent(p.price, p.originalPrice);
        const user = window.EbookHubAuth?.getCurrentUser();
        const isOwn = user && (p.sellerId === user.id || (p.sellerEmail && p.sellerEmail.toLowerCase() === user.email.toLowerCase()));
        const isOwned = window.EbookHubAuth?.getOwnedProductIds().has(String(p.id));
        const ownedLink = isOwned ? window.EbookHubAuth?.getOwnedProductLink(p.id) : null;

        const safeUrl = window.EbookHubAuth?.sanitizeUrl || (u => u);
        const gallery = (Array.isArray(p.images) && p.images.length ? p.images : [p.image]).map(u => safeUrl(u, true));
        const isWished = window.EbookHubAuth?.getWishlistIds ? window.EbookHubAuth.getWishlistIds().has(String(p.id)) : false;
        const storeHref = p.sellerId ? `/store.html?seller=${encodeURIComponent(p.sellerId)}` : "";
        const previewHref = p.previewUrl ? safeUrl(p.previewUrl, false) : "";

        body.innerHTML = `
            <div class="detail-modal-grid">
                <div>
                    <div class="detail-modal-img">
                        <img id="detailMainImg" src="${esc(gallery[0])}" alt="${esc(p.title)}">
                    </div>
                    ${gallery.length > 1 ? `
                        <div class="detail-thumbs" id="detailThumbs">
                            ${gallery.map((src, idx) => `
                                <button type="button" class="detail-thumb-btn ${idx === 0 ? "active" : ""}" data-thumb-src="${esc(src)}" aria-label="Foto ${idx + 1}">
                                    <img src="${esc(src)}" alt="Foto ${idx + 1}">
                                </button>
                            `).join("")}
                        </div>
                    ` : ""}
                    <div class="detail-specs">
                        <div><span>Format</span><strong>${esc(p.format || p.type)}</strong></div>
                        <div><span>Isi / Ukuran</span><strong>${esc(p.pages || p.size || "File Digital")}</strong></div>
                        <div><span>Penjual</span><strong>${storeHref ? `<a href="${storeHref}" class="seller-chip-link" style="display:inline-flex;align-items:center;gap:4px;">${esc(p.seller || "EbookHub")} ${p.sellerVerified !== false ? verSvg : ""}</a>` : `<span style="display:inline-flex;align-items:center;gap:4px;">${esc(p.seller || "EbookHub")} ${p.sellerVerified !== false ? verSvg : ""}</span>`}</strong></div>
                        <div><span>Pengiriman</span><strong style="color:var(--brand);">Instan di Akun</strong></div>
                    </div>
                </div>
                <div>
                    <span class="section-kicker">${esc(p.category)}</span>
                    <h2 style="font-family:var(--font-serif);font-size:1.55rem;line-height:1.22;margin:6px 0 8px;">${esc(p.title)}</h2>
                    <div style="font-size:0.85rem;color:var(--muted);margin-bottom:14px;">
                        <strong style="color:var(--ink);">&#9733; ${Number(p.rating || 5).toFixed(1)}</strong> · ${Number(p.sales || 0).toLocaleString("id-ID")} terjual · Akses Permanen
                    </div>
                    <p class="product-detail-desc">${esc(p.description)}</p>
                    <div style="padding:14px 16px;background:var(--bg);border:1px solid var(--border);border-radius:var(--r-sm);margin-bottom:18px;display:flex;align-items:baseline;gap:10px;flex-wrap:wrap;">
                        <strong style="font-size:1.45rem;color:var(--ink);">${formatRupiah(p.price)}</strong>
                        ${p.originalPrice > p.price ? `<span class="price-old">${formatRupiah(p.originalPrice)}</span>` : ""}
                        ${disc > 0 ? `<span class="badge-discount">Hemat ${disc}%</span>` : ""}
                    </div>
                    <div style="display:flex;gap:10px;flex-wrap:wrap;margin-bottom:10px;">
                        ${isOwn
                            ? `<button type="button" class="btn btn-secondary" style="flex:1;" id="detailEditOwnBtn">Edit Produk Ini</button>`
                            : isOwned
                                ? `<button type="button" class="btn btn-primary" style="flex:1;" id="detailAccessFileBtn">Akses File Produk</button>`
                                : `
                                    <button type="button" class="btn btn-primary" style="flex:1;" id="detailBuyBtn">Beli Sekarang</button>
                                    <button type="button" class="btn btn-secondary" id="detailAddCartBtn">+ Keranjang</button>
                                    <button type="button" class="btn btn-secondary ${isWished ? "wishlist-btn-active" : ""}" id="detailWishlistBtn" title="Simpan ke Wishlist">${isWished ? "&#9829; Disimpan" : "&#9825; Wishlist"}</button>
                                `
                        }
                    </div>
                    <div style="display:flex;gap:8px;flex-wrap:wrap;">
                        <button type="button" class="btn btn-secondary btn-sm" id="detailShareBtn">Bagikan Link</button>
                        ${previewHref && previewHref !== "#" ? `<a href="${esc(previewHref)}" target="_blank" rel="noopener noreferrer" class="btn btn-secondary btn-sm">Lihat Sample Gratis &#8599;</a>` : ""}
                        ${storeHref ? `<a href="${storeHref}" class="btn btn-ghost btn-sm">Kunjungi Toko Penjual</a>` : ""}
                    </div>
                </div>
            </div>
            <div class="detail-reviews-section" id="detailReviewsSection">
                <div class="review-loading">Memuat ulasan pembeli...</div>
            </div>
        `;

        body.querySelectorAll("[data-thumb-src]").forEach(btn => {
            btn.addEventListener("click", () => {
                const mainImg = document.getElementById("detailMainImg");
                if (mainImg) mainImg.src = btn.dataset.thumbSrc;
                body.querySelectorAll("[data-thumb-src]").forEach(b => b.classList.remove("active"));
                btn.classList.add("active");
            });
        });

        document.getElementById("detailBuyBtn")?.addEventListener("click", () => {
            modal.classList.remove("open");
            if (window.history && typeof window.history.replaceState === "function") {
                try { window.history.replaceState(null, "", "/"); } catch (_) {}
            }
            addToCart(p.id, true);
        });
        document.getElementById("detailAddCartBtn")?.addEventListener("click", () => {
            addToCart(p.id, false);
        });
        document.getElementById("detailWishlistBtn")?.addEventListener("click", async e => {
            const nowWished = await window.EbookHubAuth?.toggleWishlist(p.id);
            const btn = e.currentTarget;
            if (btn) {
                btn.classList.toggle("wishlist-btn-active", Boolean(nowWished));
                btn.innerHTML = nowWished ? "&#9829; Disimpan" : "&#9825; Wishlist";
            }
        });
        document.getElementById("detailEditOwnBtn")?.addEventListener("click", () => {
            modal.classList.remove("open");
            if (window.history && typeof window.history.replaceState === "function") {
                try { window.history.replaceState(null, "", "/"); } catch (_) {}
            }
            openEditProductModal(p.id);
        });
        document.getElementById("detailShareBtn")?.addEventListener("click", () => {
            if (typeof window.shareProductLink === "function") {
                window.shareProductLink(p);
            }
        });
        document.getElementById("detailAccessFileBtn")?.addEventListener("click", () => {
            if (typeof window.openSecureProductFile === "function") {
                window.openSecureProductFile(p.id, ownedLink || null);
            }
        });

        // Update URL address bar ke clean SEO URL (/nama-toko/nama-produk-singkat) & judul halaman
        if (typeof window.getProductSeoPath === "function" && window.history && typeof window.history.replaceState === "function") {
            const seoPath = window.getProductSeoPath(p);
            if (seoPath && seoPath !== "/" && window.location.pathname !== seoPath) {
                try {
                    window.history.replaceState({ productId: p.id }, "", seoPath);
                } catch (_) {}
            }
        }
        document.title = `${p.title} — ${p.seller || "EbookHub"} | EbookHub`;

        modal.classList.add("open");
        loadDetailReviews(p, { user, isOwn, isOwned });
    }

    function renderStarsHtml(rating) {
        const val = Math.round(Number(rating || 5));
        let html = "";
        for (let i = 1; i <= 5; i++) {
            html += `<span class="star-char ${i <= val ? "filled" : ""}" aria-hidden="true">&#9733;</span>`;
        }
        return `<span class="review-stars" aria-label="Rating ${val} dari 5">${html}</span>`;
    }

    async function loadDetailReviews(product, ctx) {
        const section = document.getElementById("detailReviewsSection");
        if (!section) return;
        const esc = window.EbookHubAuth?.escapeHtml || (s => s);
        const { user, isOwn, isOwned } = ctx;

        const reviews = typeof window.fetchProductReviews === "function"
            ? await window.fetchProductReviews(product.id)
            : [];

        const myReview = user ? reviews.find(r => r.user_id === user.id) : null;
        const avg = reviews.length
            ? (reviews.reduce((sum, r) => sum + Number(r.rating || 5), 0) / reviews.length).toFixed(1)
            : Number(product.rating || 5).toFixed(1);

        const initialRating = myReview ? Number(myReview.rating) : 5;

        const formHtml = (isOwned && !isOwn && user) ? `
            <form class="review-form-box" id="detailReviewForm">
                <div class="review-form-head">
                    <strong>${myReview ? "Ulasan Anda" : "Tulis Rating & Ulasan"}</strong>
                    <span class="review-verified-pill">Pembeli Terverifikasi</span>
                </div>
                <div class="star-picker" id="detailStarPicker" role="radiogroup" aria-label="Pilih rating 1 sampai 5 bintang">
                    ${[1, 2, 3, 4, 5].map(n => `
                        <button type="button" class="star-pick-btn ${n <= initialRating ? "active" : ""}" data-star="${n}" aria-label="${n} bintang">&#9733;</button>
                    `).join("")}
                    <span class="star-picker-label" id="detailStarLabel">${initialRating} / 5</span>
                </div>
                <textarea id="detailReviewComment" class="form-control" rows="3" maxlength="1000" placeholder="Bagikan pengalaman Anda setelah menggunakan produk digital ini...">${esc(myReview?.comment || "")}</textarea>
                <div class="form-error" id="detailReviewError"></div>
                <div class="review-form-actions">
                    <button type="submit" class="btn btn-primary btn-sm" id="detailReviewSubmitBtn">
                        ${myReview ? "Perbarui Ulasan" : "Kirim Ulasan"}
                    </button>
                    ${myReview ? `<button type="button" class="btn btn-danger-soft" id="detailReviewDeleteBtn">Hapus Ulasan</button>` : ""}
                </div>
            </form>
        ` : (!isOwn ? `
            <div class="review-locked-note">
                Hanya pembeli yang sudah membeli produk ini yang dapat memberikan rating &amp; ulasan.
            </div>
        ` : "");

        const listHtml = reviews.length
            ? `<div class="review-list">
                ${reviews.map(r => {
                    const initial = (r.user_name || "P").trim().charAt(0).toUpperCase();
                    const dateText = r.created_at ? new Date(r.created_at).toLocaleDateString("id-ID", { day: "numeric", month: "short", year: "numeric" }) : "";
                    return `
                    <article class="review-item">
                        <div class="review-item-head">
                            <div class="review-author">
                                <span class="review-avatar">${esc(initial)}</span>
                                <div>
                                    <strong>${esc(r.user_name || "Pembeli")}</strong>
                                    <div class="review-meta-row">
                                        ${renderStarsHtml(r.rating)}
                                        <span class="review-date">${esc(dateText)}</span>
                                    </div>
                                </div>
                            </div>
                            <span class="review-verified-pill">Pembeli</span>
                        </div>
                        ${r.comment ? `<p class="review-comment">${esc(r.comment)}</p>` : `<p class="review-comment review-comment-empty">Memberikan rating ${Number(r.rating)}/5 tanpa komentar.</p>`}
                    </article>
                    `;
                }).join("")}
               </div>`
            : `<p class="review-empty">Belum ada ulasan untuk produk ini.${isOwned && !isOwn ? " Jadilah pembeli pertama yang memberikan ulasan!" : ""}</p>`;

        section.innerHTML = `
            <div class="review-section-header">
                <div>
                    <h3>Ulasan Pembeli</h3>
                    <div class="review-summary-line">
                        ${renderStarsHtml(avg)}
                        <strong>${avg}</strong>
                        <span>(${reviews.length} ulasan)</span>
                    </div>
                </div>
            </div>
            ${formHtml}
            ${listHtml}
        `;

        // Bind Star Picker & Review Form
        let selectedRating = initialRating;
        const starBtns = section.querySelectorAll("[data-star]");
        const starLabel = section.querySelector("#detailStarLabel");

        const updateStarsUI = val => {
            selectedRating = val;
            starBtns.forEach(b => b.classList.toggle("active", Number(b.dataset.star) <= val));
            if (starLabel) starLabel.textContent = `${val} / 5`;
        };

        starBtns.forEach(btn => {
            btn.addEventListener("click", () => updateStarsUI(Number(btn.dataset.star)));
        });

        section.querySelector("#detailReviewForm")?.addEventListener("submit", async e => {
            e.preventDefault();
            const errEl = section.querySelector("#detailReviewError");
            const submitBtn = section.querySelector("#detailReviewSubmitBtn");
            const comment = section.querySelector("#detailReviewComment").value.trim();
            errEl.textContent = "";

            submitBtn.disabled = true;
            submitBtn.textContent = "Menyimpan...";
            try {
                await window.saveProductReview({
                    productId: product.id,
                    userId: user.id,
                    userName: user.name,
                    rating: selectedRating,
                    comment
                });
                window.EbookHubAuth?.showToast("Terima kasih! Ulasan Anda berhasil disimpan.", "success");
                await loadDetailReviews(product, ctx);
                renderCatalog();
            } catch (err) {
                errEl.textContent = "Gagal menyimpan ulasan: " + err.message;
                submitBtn.disabled = false;
                submitBtn.textContent = myReview ? "Perbarui Ulasan" : "Kirim Ulasan";
            }
        });

        section.querySelector("#detailReviewDeleteBtn")?.addEventListener("click", async () => {
            if (!myReview || !confirm("Hapus ulasan Anda untuk produk ini?")) return;
            try {
                await window.deleteProductReview(myReview.id);
                window.EbookHubAuth?.showToast("Ulasan Anda telah dihapus.", "info");
                await loadDetailReviews(product, ctx);
                renderCatalog();
            } catch (err) {
                window.EbookHubAuth?.showToast("Gagal menghapus ulasan: " + err.message, "error");
            }
        });
    }

    /* ----------------------------------------------------------------------
       Cart Drawer & Checkout
    ---------------------------------------------------------------------- */
    function openCartDrawer() {
        renderCartDrawer();
        document.getElementById("cartDrawerBackdrop")?.classList.add("open");
    }

    function closeCartDrawer() {
        document.getElementById("cartDrawerBackdrop")?.classList.remove("open");
    }

    function renderCartDrawer() {
        const listEl = document.getElementById("cartItemsList");
        const totalEl = document.getElementById("cartTotalPrice");
        const footerEl = document.getElementById("cartFooter");
        if (!listEl) return;

        const cart = getCart();
        const esc = window.EbookHubAuth?.escapeHtml || (s => s);

        if (!cart.length) {
            listEl.innerHTML = `
                <div style="text-align:center;padding:56px 16px;color:var(--muted);">
                    <svg width="36" height="36" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" style="margin:0 auto 12px;opacity:0.5;" aria-hidden="true">
                        <circle cx="9" cy="21" r="1"></circle>
                        <circle cx="20" cy="21" r="1"></circle>
                        <path d="M1 1h4l2.68 13.39a2 2 0 0 0 2 1.61h9.72a2 2 0 0 0 2-1.61L23 6H6"></path>
                    </svg>
                    <strong style="display:block;color:var(--ink);margin-bottom:4px;">Keranjang masih kosong</strong>
                    <p style="font-size:0.86rem;">Tambahkan produk digital dari katalog untuk melanjutkan ke pembayaran.</p>
                </div>
            `;
            if (footerEl) footerEl.style.display = "none";
            return;
        }

        if (footerEl) footerEl.style.display = "block";
        const subtotal = cart.reduce((sum, item) => sum + Number(item.price || 0), 0);
        let discountAmount = 0;
        if (state.appliedCoupon) {
            if (state.appliedCoupon.discount_type === "percent") {
                discountAmount = Math.floor((subtotal * Math.min(100, Number(state.appliedCoupon.discount_value || 0))) / 100);
                if (state.appliedCoupon.max_discount > 0) {
                    discountAmount = Math.min(discountAmount, state.appliedCoupon.max_discount);
                }
            } else {
                discountAmount = Math.min(subtotal, Number(state.appliedCoupon.discount_amount || state.appliedCoupon.discount_value || 0));
            }
        }
        const afterDiscount = Math.max(0, subtotal - discountAmount);
        const serviceFee = state.paymentMethod !== "OmQris"
            && afterDiscount > 0
            && typeof calculateMidtransFee === "function"
            ? calculateMidtransFee(afterDiscount, state.paymentMethod)
            : 0;
        const grandTotal = afterDiscount + serviceFee;

        const subtotalEl = document.getElementById("cartSubtotalPrice");
        const discountRowEl = document.getElementById("cartDiscountRow");
        const discountLabelEl = document.getElementById("cartDiscountLabel");
        const discountPriceEl = document.getElementById("cartDiscountPrice");
        const feeLabelEl = document.getElementById("cartFeeLabel");
        const feeEl = document.getElementById("cartServiceFee");
        if (subtotalEl) subtotalEl.textContent = formatRupiah(subtotal);
        if (discountRowEl) {
            discountRowEl.style.display = discountAmount > 0 ? "flex" : "none";
            if (discountLabelEl) discountLabelEl.textContent = `Diskon Kupon (${state.appliedCoupon?.code || ""})`;
            if (discountPriceEl) discountPriceEl.textContent = "-" + formatRupiah(discountAmount);
        }
        if (feeLabelEl) feeLabelEl.textContent = state.paymentMethod === "OmQris" ? "Biaya QRIS OmQris" : `Biaya Layanan (${state.paymentMethod})`;
        if (feeEl) feeEl.textContent = state.paymentMethod === "OmQris" ? "Ditampilkan saat pembayaran" : formatRupiah(serviceFee);
        if (totalEl) totalEl.textContent = formatRupiah(grandTotal);

        listEl.innerHTML = cart.map(item => `
            <div class="cart-item">
                <img src="${esc(item.image)}" alt="${esc(item.title)}">
                <div class="cart-item-info">
                    <h4>${esc(item.title)}</h4>
                    <div style="font-size:0.75rem;color:var(--muted);">${esc(item.type || "Produk Digital")}</div>
                    <div class="cart-price">${formatRupiah(item.price)}</div>
                </div>
                <button type="button" class="btn-danger-soft" data-remove-cart="${item.id}" aria-label="Hapus dari keranjang">&times;</button>
            </div>
        `).join("");

        listEl.querySelectorAll("[data-remove-cart]").forEach(btn => {
            btn.addEventListener("click", () => removeFromCart(btn.dataset.removeCart));
        });
    }

    async function applyCartCoupon() {
        const input = document.getElementById("cartCouponInput");
        const statusEl = document.getElementById("cartCouponStatus");
        const btn = document.getElementById("applyCouponBtn");
        if (!input || !statusEl) return;

        const code = input.value.trim().toUpperCase();
        if (!code) {
            state.appliedCoupon = null;
            statusEl.textContent = "";
            statusEl.className = "coupon-status-text";
            renderCartDrawer();
            return;
        }

        const cart = getCart();
        const subtotal = cart.reduce((sum, item) => sum + Number(item.price || 0), 0);
        if (subtotal <= 0) return;

        if (btn) {
            btn.disabled = true;
            btn.textContent = "Cek...";
        }

        try {
            const res = await window.validateCouponInSupabase(code, subtotal);
            if (res && res.valid) {
                state.appliedCoupon = {
                    code: res.code || code,
                    discount_type: res.discount_type,
                    discount_value: Number(res.discount_value || 0),
                    discount_amount: Number(res.discount_amount || 0)
                };
                statusEl.textContent = `Kupon ${state.appliedCoupon.code} aktif! Hemat ${formatRupiah(state.appliedCoupon.discount_amount)}.`;
                statusEl.className = "coupon-status-text ok";
            } else {
                state.appliedCoupon = null;
                statusEl.textContent = res?.message || "Kode promo tidak valid.";
                statusEl.className = "coupon-status-text err";
            }
        } catch (err) {
            state.appliedCoupon = null;
            statusEl.textContent = "Gagal memeriksa kupon: " + err.message;
            statusEl.className = "coupon-status-text err";
        } finally {
            if (btn) {
                btn.disabled = false;
                btn.textContent = "Terapkan";
            }
            renderCartDrawer();
        }
    }

    async function processCheckout() {
        const cart = getCart();
        if (!cart.length) return;

        const user = window.EbookHubAuth?.getCurrentUser();
        if (!user) {
            closeCartDrawer();
            window.EbookHubAuth?.showToast("Masuk atau daftar akun terlebih dahulu untuk menyelesaikan pembelian.", "info");
            window.EbookHubAuth?.openAuthModal("login", () => {
                openCartDrawer();
            });
            return;
        }

        const btn = document.getElementById("checkoutBtn");
        if (btn) {
            btn.disabled = true;
            btn.textContent = state.paymentMethod === "OmQris" ? "Menghubungkan ke OmQris..." : "Menghubungkan ke Midtrans...";
        }

        try {
            const productIds = cart.map(item => item.id);

            if (btn) {
                btn.textContent = state.paymentMethod === "OmQris"
                    ? "Menghubungkan ke OmQris..."
                    : "Menghubungkan ke Midtrans...";
            }

            const tx = state.paymentMethod === "OmQris"
                ? await window.EbookHubAuth.createOmQrisInvoice({
                    productIds,
                    couponCode: state.appliedCoupon?.code || ""
                })
                : await window.EbookHubAuth.createMidtransTransaction({
                    productIds,
                    paymentMethod: state.paymentMethod,
                    couponCode: state.appliedCoupon?.code || ""
                });

            saveCart([]);
            state.appliedCoupon = null;
            const couponInput = document.getElementById("cartCouponInput");
            const couponStatus = document.getElementById("cartCouponStatus");
            if (couponInput) couponInput.value = "";
            if (couponStatus) couponStatus.textContent = "";
            closeCartDrawer();

            if (tx.payment_url) {
                window.EbookHubAuth.showToast("Membuka pembayaran OmQris...", "info");
                window.location.assign(tx.payment_url);
                return;
            }

            if (tx.free_checkout || tx.status === "paid") {
                if (typeof window.fetchProductsFromSupabase === "function") {
                    await window.fetchProductsFromSupabase();
                }
                renderCatalog();
                window.EbookHubAuth.showToast("Pesanan berhasil! File produk sudah tersedia di menu Pembelian.", "success");
                window.EbookHubAuth.openAccountModal("orders");
                return;
            }

            if (tx.snap_token) {
                const snapLoaded = typeof window.loadMidtransSnapScript === "function"
                    ? await window.loadMidtransSnapScript(Boolean(tx.is_production))
                    : Boolean(window.snap);

                if (snapLoaded && window.snap && typeof window.snap.pay === "function") {
                    window.snap.pay(tx.snap_token, {
                        onSuccess: async () => {
                            await window.EbookHubAuth.refreshProfile();
                            if (typeof window.fetchProductsFromSupabase === "function") {
                                await window.fetchProductsFromSupabase();
                            }
                            renderCatalog();
                            window.EbookHubAuth.showToast("Pembayaran berhasil! File produk sudah dapat diakses.", "success");
                            window.EbookHubAuth.openAccountModal("orders");
                        },
                        onPending: async () => {
                            await window.EbookHubAuth.refreshProfile();
                            window.EbookHubAuth.showToast("Pesanan dibuat. Selesaikan pembayaran Anda melalui Midtrans.", "info");
                            window.EbookHubAuth.openAccountModal("orders");
                        },
                        onError: () => {
                            window.EbookHubAuth.showToast("Pembayaran gagal. Anda dapat mencoba lagi di menu Pembelian.", "error");
                            window.EbookHubAuth.openAccountModal("orders");
                        },
                        onClose: () => {
                            window.EbookHubAuth.showToast("Jendela pembayaran ditutup. Lanjutkan kapan saja di menu Pembelian.", "info");
                            window.EbookHubAuth.openAccountModal("orders");
                        }
                    });
                } else if (tx.redirect_url) {
                    window.EbookHubAuth.showToast("Membuka halaman pembayaran Midtrans...", "info");
                    window.open(tx.redirect_url, "_blank", "noopener,noreferrer");
                    window.EbookHubAuth.openAccountModal("orders");
                } else {
                    window.EbookHubAuth.openAccountModal("orders");
                }
            }
        } catch (err) {
            window.EbookHubAuth?.showToast("Gagal memproses pembayaran: " + err.message, "error");
        } finally {
            if (btn) {
                btn.disabled = false;
                btn.textContent = "Bayar & Akses File";
            }
        }
    }

    /* ----------------------------------------------------------------------
       Sell / Edit Digital Product Modal (Verified Sellers Only)
    ---------------------------------------------------------------------- */
    function openSellModal(presetCategory = null) {
        const user = window.EbookHubAuth?.getCurrentUser();
        if (!user) {
            window.EbookHubAuth?.showToast("Masuk akun terlebih dahulu untuk mulai berjualan.", "info");
            window.EbookHubAuth?.openAuthModal("register", () => {
                openSellModal(presetCategory);
            });
            return;
        }

        if (!window.EbookHubAuth?.isVerifiedSeller(user.email)) {
            const ver = window.EbookHubAuth?.getSellerVerification(user.email);
            window.EbookHubAuth?.showToast(
                ver.status === "pending"
                    ? "Verifikasi penjual Anda masih ditinjau. Selesaikan verifikasi terlebih dahulu."
                    : "Lengkapi verifikasi penjual (profil toko, rekening & OTP) sebelum menerbitkan produk.",
                "info"
            );
            window.EbookHubAuth?.openSellerVerificationModal(() => {
                openSellModal(presetCategory);
            });
            return;
        }

        const ver = window.EbookHubAuth.getSellerVerification(user.email);
        const form = document.getElementById("sellProductForm");
        form?.reset();
        sellPhotoList = [];
        renderSellPhotosGrid();
        document.getElementById("sellEditId").value = "";
        if (typeof presetCategory === "string" && presetCategory) {
            const sel = document.getElementById("sellCategory");
            if (sel && Array.from(sel.options).some(o => o.value === presetCategory)) {
                sel.value = presetCategory;
            }
        }
        document.getElementById("sellModalTitle").textContent = "Terbitkan Produk Digital";
        document.getElementById("sellModalSubtitle").textContent = "Lengkapi detail produk agar pembeli memahami isi materi sebelum membeli.";
        document.getElementById("sellSubmitBtn").textContent = "Terbitkan Produk";
        document.getElementById("sellFormError").textContent = "";
        document.getElementById("sellStoreBadge").innerHTML = `
            <span class="badge-status badge-verified">${window.EbookHubAuth.VERIFIED_ICON_SVG} Toko Terverifikasi: ${window.EbookHubAuth.escapeHtml(ver.storeName || user.name)}</span>
        `;
        document.getElementById("sellModal")?.classList.add("open");
    }

    function openEditProductModal(productId) {
        const user = window.EbookHubAuth?.getCurrentUser();
        if (!user) return;
        const prod = getAllProducts().find(p => String(p.id) === String(productId) && (p.sellerId === user.id || p.sellerEmail?.toLowerCase() === user.email.toLowerCase()));
        if (!prod) return;

        const ver = window.EbookHubAuth.getSellerVerification(user.email);
        const existingImgs = Array.isArray(prod.images) && prod.images.length ? prod.images : (prod.image ? [prod.image] : []);
        sellPhotoList = existingImgs.slice(0, MAX_PRODUCT_PHOTOS).map(url => ({ url, preview: url }));
        renderSellPhotosGrid();

        document.getElementById("sellEditId").value = String(prod.id);
        document.getElementById("sellTitle").value = prod.title || "";
        document.getElementById("sellCategory").value = prod.category || "Bisnis";
        document.getElementById("sellType").value = prod.type || "";
        document.getElementById("sellPrice").value = prod.price || "";
        document.getElementById("sellOriginalPrice").value = prod.originalPrice || "";
        const driveInput = document.getElementById("sellDrive");
        driveInput.value = "";
        driveInput.placeholder = "Memuat tautan file aman...";
        const previewInput = document.getElementById("sellPreviewUrl");
        if (previewInput) previewInput.value = prod.previewUrl || "";
        document.getElementById("sellDesc").value = prod.description || "";
        document.getElementById("sellFormError").textContent = "";
        document.getElementById("sellModalTitle").textContent = "Edit Produk Digital";
        document.getElementById("sellModalSubtitle").textContent = "Perbarui informasi atau harga produk Anda.";
        document.getElementById("sellSubmitBtn").textContent = "Simpan Perubahan";
        document.getElementById("sellStoreBadge").innerHTML = `
            <span class="badge-status badge-verified">${window.EbookHubAuth.VERIFIED_ICON_SVG} Toko Terverifikasi: ${window.EbookHubAuth.escapeHtml(ver.storeName || user.name)}</span>
        `;
        document.getElementById("sellModal")?.classList.add("open");

        if (typeof window.getSecureProductFileUrl === "function") {
            window.getSecureProductFileUrl(prod.id).then(secureUrl => {
                if (document.getElementById("sellEditId")?.value === String(prod.id)) {
                    driveInput.value = secureUrl || prod.drive || "";
                    driveInput.placeholder = "https://drive.google.com/...";
                }
            });
        } else {
            driveInput.value = prod.drive || "";
            driveInput.placeholder = "https://drive.google.com/...";
        }
    }

    window.openSellModal = openSellModal;
    window.openEditProductModal = openEditProductModal;
    window.openProductDetail = openProductDetail;

    /* ----------------------------------------------------------------------
       Initialization
    ---------------------------------------------------------------------- */
    document.addEventListener("DOMContentLoaded", () => {
        updateCartBadge();
        renderCatalog();

        const navbar = document.getElementById("navbar");
        window.addEventListener("scroll", () => {
            navbar?.classList.toggle("scrolled", window.scrollY > 8);
        });

        // Mobile Drawer
        const mobileDrawer = document.getElementById("mobileDrawer");
        document.getElementById("openMobileMenu")?.addEventListener("click", () => mobileDrawer?.classList.add("open"));
        document.getElementById("closeMobileMenu")?.addEventListener("click", () => mobileDrawer?.classList.remove("open"));
        document.getElementById("closeMobileBackdrop")?.addEventListener("click", () => mobileDrawer?.classList.remove("open"));
        document.querySelectorAll(".mob-link").forEach(link => {
            link.addEventListener("click", () => mobileDrawer?.classList.remove("open"));
        });

        // Header Search
        document.getElementById("headerSearchForm")?.addEventListener("submit", e => {
            e.preventDefault();
            const q = document.getElementById("headerSearchInput").value;
            state.search = q;
            state.page = 1;
            const inlineInput = document.getElementById("catalogSearchInput");
            if (inlineInput) inlineInput.value = q;
            renderCatalog();
            document.getElementById("katalog")?.scrollIntoView({ behavior: "smooth" });
        });

        // Inline Search & Sort
        document.getElementById("catalogSearchInput")?.addEventListener("input", e => {
            state.search = e.target.value;
            state.page = 1;
            renderCatalog();
        });

        document.getElementById("catalogSort")?.addEventListener("change", e => {
            state.sort = e.target.value;
            state.page = 1;
            renderCatalog();
        });

        // Category Tabs
        document.querySelectorAll(".cat-pill").forEach(btn => {
            btn.addEventListener("click", () => selectCategory(btn.dataset.cat, false));
        });

        // Footer Category Shortcuts
        document.querySelectorAll("[data-footer-cat]").forEach(link => {
            link.addEventListener("click", () => selectCategory(link.dataset.footerCat, false));
        });

        // Cart Drawer
        document.getElementById("openCartBtn")?.addEventListener("click", openCartDrawer);
        document.getElementById("closeCartBtn")?.addEventListener("click", closeCartDrawer);
        document.getElementById("cartDrawerBackdrop")?.addEventListener("click", e => {
            if (e.target.id === "cartDrawerBackdrop") closeCartDrawer();
        });

        document.querySelectorAll(".pay-option").forEach(btn => {
            btn.addEventListener("click", () => {
                state.paymentMethod = btn.dataset.pay;
                document.querySelectorAll(".pay-option").forEach(b => b.classList.remove("active"));
                btn.classList.add("active");
                renderCartDrawer();
            });
        });

        document.getElementById("applyCouponBtn")?.addEventListener("click", applyCartCoupon);
        document.getElementById("cartCouponInput")?.addEventListener("keydown", e => {
            if (e.key === "Enter") {
                e.preventDefault();
                applyCartCoupon();
            }
        });
        document.getElementById("checkoutBtn")?.addEventListener("click", processCheckout);

        // Detail Modal Close & restore clean home URL
        const defaultHomeTitle = document.title;
        const closeDetailAndRestoreUrl = () => {
            detailModal?.classList.remove("open");
            document.title = defaultHomeTitle;
            if (window.history && typeof window.history.replaceState === "function") {
                const segs = window.location.pathname.replace(/^\/+|\/+$/g, "").split("/").filter(Boolean);
                if (segs.length === 2 || new URLSearchParams(window.location.search).has("p")) {
                    try {
                        window.history.replaceState(null, "", "/");
                    } catch (_) {}
                }
            }
        };
        const detailModal = document.getElementById("detailModal");
        document.getElementById("closeDetailModal")?.addEventListener("click", closeDetailAndRestoreUrl);
        detailModal?.addEventListener("click", e => {
            if (e.target === detailModal) closeDetailAndRestoreUrl();
        });

        // Sell & Verification triggers
        document.getElementById("heroSellBtn")?.addEventListener("click", () => openSellModal());
        document.getElementById("openSellModalBtn")?.addEventListener("click", () => openSellModal());
        document.getElementById("openVerifyDirectBtn")?.addEventListener("click", () => {
            window.EbookHubAuth?.openSellerVerificationModal(() => openSellModal());
        });
        document.getElementById("openSellerAccountBtn")?.addEventListener("click", () => {
            window.EbookHubAuth?.openAccountModal("selling");
        });

        const sellModal = document.getElementById("sellModal");
        document.getElementById("closeSellModal")?.addEventListener("click", () => sellModal?.classList.remove("open"));
        sellModal?.addEventListener("click", e => {
            if (e.target === sellModal) sellModal.classList.remove("open");
        });

        // Multi-Photo Upload (Minimal 1, Maksimal 3 Foto ke Supabase Storage)
        const photosInput = document.getElementById("sellPhotosInput");
        photosInput?.addEventListener("change", () => {
            const files = Array.from(photosInput.files || []);
            const errEl = document.getElementById("sellFormError");
            errEl.textContent = "";

            for (const file of files) {
                if (sellPhotoList.length >= MAX_PRODUCT_PHOTOS) {
                    window.EbookHubAuth?.showToast(`Maksimal ${MAX_PRODUCT_PHOTOS} foto produk.`, "info");
                    break;
                }
                if (!/^image\/(jpeg|png|webp)$/i.test(file.type)) {
                    errEl.textContent = "Format foto harus JPG, PNG, atau WebP.";
                    continue;
                }
                if (file.size > 10 * 1024 * 1024) {
                    errEl.textContent = `Foto "${file.name}" melebihi batas 10 MB.`;
                    continue;
                }
                sellPhotoList.push({
                    file,
                    preview: URL.createObjectURL(file)
                });
            }

            photosInput.value = "";
            renderSellPhotosGrid();
        });

        // Submit Sell / Edit Form (ke Supabase)
        document.getElementById("sellProductForm")?.addEventListener("submit", async e => {
            e.preventDefault();
            const user = window.EbookHubAuth?.getCurrentUser();
            if (!user || !window.EbookHubAuth?.isVerifiedSeller(user.email)) {
                sellModal.classList.remove("open");
                openSellModal();
                return;
            }

            const editId = document.getElementById("sellEditId").value.trim();
            const title = document.getElementById("sellTitle").value.trim();
            const category = document.getElementById("sellCategory").value;
            const type = document.getElementById("sellType").value.trim();
            const price = Number(document.getElementById("sellPrice").value);
            const originalPrice = Number(document.getElementById("sellOriginalPrice").value) || 0;
            const drive = document.getElementById("sellDrive").value.trim();
            const previewUrl = (document.getElementById("sellPreviewUrl")?.value || "").trim();
            const description = document.getElementById("sellDesc").value.trim();
            const errEl = document.getElementById("sellFormError");
            const submitBtn = document.getElementById("sellSubmitBtn");
            errEl.textContent = "";

            if (title.length < 5) {
                errEl.textContent = "Nama produk minimal 5 karakter.";
                return;
            }
            if (price < 5000) {
                errEl.textContent = "Harga jual minimal Rp 5.000.";
                return;
            }
            if (!/^https?:\/\/.+/i.test(drive)) {
                errEl.textContent = "Tautan file harus diawali https:// atau http://.";
                return;
            }
            if (previewUrl && !/^https?:\/\/.+/i.test(previewUrl)) {
                errEl.textContent = "Tautan preview harus diawali https:// atau http://.";
                return;
            }
            if (sellPhotoList.length < MIN_PRODUCT_PHOTOS) {
                errEl.textContent = `Wajib mengunggah minimal ${MIN_PRODUCT_PHOTOS} foto produk.`;
                return;
            }
            if (sellPhotoList.length > MAX_PRODUCT_PHOTOS) {
                errEl.textContent = `Maksimal ${MAX_PRODUCT_PHOTOS} foto produk.`;
                return;
            }

            const ver = window.EbookHubAuth.getSellerVerification(user.email);
            const storeName = ver.storeName || user.name;
            const prevBtnText = submitBtn.textContent;
            submitBtn.disabled = true;
            submitBtn.textContent = "Mengunggah foto & menyimpan...";

            try {
                if (editId) {
                    await window.updateProductInSupabase(editId, {
                        title,
                        short_title: title.slice(0, 24),
                        category,
                        type,
                        format: type,
                        price,
                        original_price: originalPrice > price ? originalPrice : 0,
                        seller: storeName,
                        seller_verified: true,
                        drive,
                        preview_url: previewUrl || null,
                        description
                    }, sellPhotoList, user.id);

                    window.EbookHubAuth.showToast("Perubahan produk berhasil disimpan.", "success");
                } else {
                    const slugBase = title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
                    await window.createProductInSupabase({
                        slug: `${slugBase}-${String(Date.now()).slice(-4)}`,
                        title,
                        short_title: title.slice(0, 24),
                        category,
                        type,
                        format: type,
                        price,
                        original_price: originalPrice > price ? originalPrice : 0,
                        seller_id: user.id,
                        seller: storeName,
                        seller_email: user.email,
                        seller_verified: true,
                        pages: "File Digital",
                        size: "Instan",
                        rating: 5.0,
                        sales: 0,
                        drive,
                        preview_url: previewUrl || null,
                        description
                    }, sellPhotoList);

                    window.EbookHubAuth.showToast("Produk berhasil diterbitkan ke katalog EbookHub.", "success");
                }

                e.target.reset();
                sellPhotoList = [];
                renderSellPhotosGrid();
                sellModal.classList.remove("open");
                selectCategory("Semua", true);
            } catch (err) {
                errEl.textContent = "Gagal menyimpan produk: " + err.message;
            } finally {
                submitBtn.disabled = false;
                submitBtn.textContent = prevBtnText;
            }
        });

        // Deep-link SEO Product Auto-Open (/nama-toko/nama-produk-singkat atau /?p=...)
        let seoDeepLinkHandled = false;
        function tryOpenSeoDeepLink() {
            if (seoDeepLinkHandled || typeof window.findProductBySeoPath !== "function") return;
            const allProds = typeof getAllProducts === "function" ? getAllProducts() : [];
            if (!allProds.length) return;

            const qs = new URLSearchParams(window.location.search);
            let targetPath = qs.get("p") || "";
            if (!targetPath) {
                try {
                    targetPath = sessionStorage.getItem("eh_seo_product_path") || "";
                } catch (_) {}
            }
            if (!targetPath) {
                const segs = window.location.pathname.replace(/^\/+|\/+$/g, "").split("/").filter(Boolean);
                if (segs.length === 2) {
                    targetPath = `/${segs[0]}/${segs[1]}`;
                }
            }
            if (!targetPath) return;

            const matched = window.findProductBySeoPath(targetPath, allProds);
            if (!matched) return;

            seoDeepLinkHandled = true;
            try { sessionStorage.removeItem("eh_seo_product_path"); } catch (_) {}
            openProductDetail(matched.id);
        }

        // Sync catalog on auth, product, or wishlist changes
        window.addEventListener("ebookhub:productschange", () => {
            renderCatalog();
            tryOpenSeoDeepLink();
        });
        window.addEventListener("ebookhub:authchange", renderCatalog);
        window.addEventListener("ebookhub:wishlistchange", renderCatalog);
        tryOpenSeoDeepLink();

        // Auto-open Cart/Checkout Drawer saat datang dari tombol "Beli Sekarang" di halaman produk statis
        const initialQs = new URLSearchParams(window.location.search);
        if (initialQs.get("checkout") === "1") {
            openCartDrawer();
            try { window.history.replaceState({}, "", "/"); } catch (_) {}
        }

        // FAQ Accordion & Category Filter
        const faqItems = Array.from(document.querySelectorAll(".faq-item"));
        const setFaqOpen = (targetItem, shouldOpen) => {
            faqItems.forEach(item => {
                const openNow = item === targetItem ? shouldOpen : false;
                item.classList.toggle("open", openNow);
                const qBtn = item.querySelector(".faq-q");
                if (qBtn) qBtn.setAttribute("aria-expanded", openNow ? "true" : "false");
            });
        };

        document.querySelectorAll(".faq-q").forEach(btn => {
            btn.addEventListener("click", () => {
                const item = btn.closest(".faq-item");
                if (!item) return;
                const isOpen = item.classList.contains("open");
                setFaqOpen(item, !isOpen);
            });
        });

        const faqFilterBtns = Array.from(document.querySelectorAll(".faq-filter-pill"));
        faqFilterBtns.forEach(pill => {
            pill.addEventListener("click", () => {
                const filter = pill.dataset.faqFilter || "all";
                faqFilterBtns.forEach(p => {
                    const active = p === pill;
                    p.classList.toggle("active", active);
                    p.setAttribute("aria-selected", active ? "true" : "false");
                });
                let firstVisible = null;
                faqItems.forEach(item => {
                    const match = filter === "all" || item.dataset.faqCat === filter;
                    item.classList.toggle("is-hidden", !match);
                    if (match && !firstVisible) firstVisible = item;
                });
                if (firstVisible) setFaqOpen(firstVisible, true);
            });
        });

        // Horizontal Auto-Scroll Promo Banner Carousel (4 detik sekali, seamless 1 arah tanpa rewind)
        const promoTrack = document.getElementById("promoBannerTrack");
        const promoDots = Array.from(document.querySelectorAll("#promoBannerDots .promo-dot"));
        if (promoTrack && promoDots.length) {
            const origSlides = Array.from(promoTrack.querySelectorAll(".promo-slide"));
            const totalSlides = promoDots.length;

            // Clone slide pertama di ujung kanan agar transisi dari slide terakhir -> awal tetap 1 arah mulus
            if (origSlides.length === totalSlides && origSlides[0]) {
                const cloneFirst = origSlides[0].cloneNode(true);
                cloneFirst.setAttribute("aria-hidden", "true");
                promoTrack.appendChild(cloneFirst);
            }

            let currentSlide = 0;
            let promoTimer = null;
            let resumeTimeout = null;
            let loopResetTimeout = null;

            const setActiveDot = idx => {
                const norm = ((idx % totalSlides) + totalSlides) % totalSlides;
                promoDots.forEach((d, i) => d.classList.toggle("active", i === norm));
            };

            const jumpInstant = idx => {
                const prevBehavior = promoTrack.style.scrollBehavior;
                promoTrack.style.scrollBehavior = "auto";
                promoTrack.scrollLeft = idx * promoTrack.clientWidth;
                promoTrack.style.scrollBehavior = prevBehavior;
            };

            const goToSlide = (idx, smooth = true) => {
                if (loopResetTimeout) {
                    clearTimeout(loopResetTimeout);
                    loopResetTimeout = null;
                }
                currentSlide = idx;
                if (!smooth) {
                    jumpInstant(currentSlide % totalSlides);
                    currentSlide = currentSlide % totalSlides;
                    setActiveDot(currentSlide);
                    return;
                }
                promoTrack.scrollTo({
                    left: currentSlide * promoTrack.clientWidth,
                    behavior: "smooth"
                });
                setActiveDot(currentSlide);

                // Jika sampai di slide clone (index === totalSlides), reset diam-diam ke slide 0
                if (currentSlide >= totalSlides) {
                    loopResetTimeout = setTimeout(() => {
                        currentSlide = 0;
                        jumpInstant(0);
                    }, 550);
                }
            };

            const stopAuto = () => {
                if (promoTimer) {
                    clearInterval(promoTimer);
                    promoTimer = null;
                }
            };

            const startAuto = () => {
                stopAuto();
                promoTimer = setInterval(() => {
                    goToSlide(currentSlide + 1, true);
                }, 4000);
            };

            promoDots.forEach(dot => {
                dot.addEventListener("click", () => {
                    goToSlide(Number(dot.dataset.slide || 0), true);
                    startAuto();
                });
            });

            // Sync dot jika user swipe manual di layar sentuh
            let scrollSyncTimer = null;
            promoTrack.addEventListener("scroll", () => {
                if (scrollSyncTimer) clearTimeout(scrollSyncTimer);
                scrollSyncTimer = setTimeout(() => {
                    const w = promoTrack.clientWidth || 1;
                    const idx = Math.round(promoTrack.scrollLeft / w);
                    if (idx >= totalSlides) {
                        currentSlide = 0;
                        jumpInstant(0);
                        setActiveDot(0);
                    } else if (idx >= 0) {
                        currentSlide = idx;
                        setActiveDot(idx);
                    }
                }, 120);
            }, { passive: true });

            promoTrack.addEventListener("mouseenter", stopAuto);
            promoTrack.addEventListener("mouseleave", startAuto);
            promoTrack.addEventListener("touchstart", () => {
                stopAuto();
                if (resumeTimeout) clearTimeout(resumeTimeout);
            }, { passive: true });
            promoTrack.addEventListener("touchend", () => {
                if (resumeTimeout) clearTimeout(resumeTimeout);
                resumeTimeout = setTimeout(startAuto, 4000);
            }, { passive: true });

            // Klik banner kategori langsung memfilter katalog (termasuk slide clone)
            promoTrack.querySelectorAll("[data-banner-cat]").forEach(link => {
                link.addEventListener("click", () => {
                    const cat = link.dataset.bannerCat;
                    if (cat) selectCategory(cat, false);
                });
            });

            window.addEventListener("resize", () => goToSlide(currentSlide % totalSlides, false));
            startAuto();
        }
    });
})();
