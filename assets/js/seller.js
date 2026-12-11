/* ==========================================================================
   EbookHub Marketplace — Halaman Profil Penjual & Kelola Produk
   ========================================================================== */

(function () {
    const MIN_PRODUCT_PHOTOS = 1;
    const MAX_PRODUCT_PHOTOS = 3;

    let sellPhotoList = [];
    let payoutLoadSeq = 0;
    let payoutHistoryTab = "payouts"; // 'payouts' | 'sales'
    let editAvatarState = {
        value: "", // "" (inisial) | "preset:..." | "https://..."
        file: null,
        previewUrl: ""
    };
    let viewState = {
        search: "",
        category: "Semua",
        sort: "newest",
        layout: "list" // 'list' | 'grid'
    };

    /* ----------------------------------------------------------------------
       Helpers
    ---------------------------------------------------------------------- */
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

    function maskAccount(acc) {
        const clean = String(acc || "").replace(/\s+/g, "");
        if (!clean) return "-";
        if (clean.length <= 4) return clean;
        return "•".repeat(Math.max(4, clean.length - 4)) + clean.slice(-4);
    }

    function formatDateId(dateStr) {
        if (!dateStr) return "-";
        const d = new Date(dateStr);
        if (Number.isNaN(d.getTime())) return String(dateStr);
        return d.toLocaleDateString("id-ID", {
            day: "numeric",
            month: "short",
            year: "numeric"
        });
    }

    function getMyProducts(user) {
        if (!user || typeof getAllProducts !== "function") return [];
        const emailLower = (user.email || "").toLowerCase();
        return getAllProducts().filter(p =>
            p.sellerId === user.id ||
            (p.sellerEmail && p.sellerEmail.toLowerCase() === emailLower)
        );
    }

    function getFilteredMyProducts(myProducts) {
        let list = [...myProducts];

        if (viewState.category !== "Semua") {
            list = list.filter(p => (p.category || "").toLowerCase() === viewState.category.toLowerCase());
        }

        if (viewState.search.trim()) {
            const q = viewState.search.trim().toLowerCase();
            list = list.filter(p =>
                (p.title || "").toLowerCase().includes(q) ||
                (p.category || "").toLowerCase().includes(q) ||
                (p.type || "").toLowerCase().includes(q) ||
                (p.description || "").toLowerCase().includes(q)
            );
        }

        if (viewState.sort === "bestseller") {
            list.sort((a, b) => (b.sales || 0) - (a.sales || 0));
        } else if (viewState.sort === "price-desc") {
            list.sort((a, b) => (b.price || 0) - (a.price || 0));
        } else if (viewState.sort === "price-asc") {
            list.sort((a, b) => (a.price || 0) - (b.price || 0));
        } else if (viewState.sort === "revenue") {
            list.sort((a, b) => ((b.sales || 0) * (b.price || 0)) - ((a.sales || 0) * (a.price || 0)));
        }

        return list;
    }

    /* ----------------------------------------------------------------------
       Multi-Photo Grid for Sell / Edit Modal
    ---------------------------------------------------------------------- */
    function renderSellPhotosGrid() {
        const grid = document.getElementById("sellPhotosGrid");
        const fileInput = document.getElementById("sellPhotosInput");
        if (!grid) return;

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
       Open Sell / Edit Product Modal
    ---------------------------------------------------------------------- */
    function openSellModal(presetCategory = null) {
        const user = window.EbookHubAuth?.getCurrentUser();
        if (!user) {
            window.EbookHubAuth?.showToast("Masuk akun terlebih dahulu untuk menambahkan produk.", "info");
            window.EbookHubAuth?.openAuthModal("login", () => openSellModal(presetCategory));
            return;
        }

        if (!window.EbookHubAuth?.isVerifiedSeller()) {
            const ver = window.EbookHubAuth?.getSellerVerification();
            window.EbookHubAuth?.showToast(
                ver?.status === "pending"
                    ? "Verifikasi penjual Anda masih ditinjau admin."
                    : "Selesaikan verifikasi penjual terlebih dahulu sebelum menambah produk.",
                "info"
            );
            window.EbookHubAuth?.openSellerVerificationModal(() => {
                renderSellerProfile();
                openSellModal(presetCategory);
            });
            return;
        }

        const ver = window.EbookHubAuth.getSellerVerification();
        const form = document.getElementById("sellProductForm");
        form?.reset();
        sellPhotoList = [];
        renderSellPhotosGrid();

        document.getElementById("sellEditId").value = "";
        if (typeof presetCategory === "string" && presetCategory && presetCategory !== "Semua") {
            const sel = document.getElementById("sellCategory");
            if (sel && Array.from(sel.options).some(o => o.value === presetCategory)) {
                sel.value = presetCategory;
            }
        }

        document.getElementById("sellModalTitle").textContent = "Tambah Produk Digital";
        document.getElementById("sellModalSubtitle").textContent = "Lengkapi detail produk agar pembeli memahami isi materi sebelum membeli.";
        document.getElementById("sellSubmitBtn").textContent = "Terbitkan Produk";
        document.getElementById("sellFormError").textContent = "";
        document.getElementById("sellStoreBadge").innerHTML = `
            <span class="badge-status badge-verified">${window.EbookHubAuth.VERIFIED_ICON_SVG} Toko Terverifikasi: ${esc(ver.storeName || user.name)}</span>
        `;
        document.getElementById("sellModal")?.classList.add("open");
    }

    function openEditProductModal(productId) {
        const user = window.EbookHubAuth?.getCurrentUser();
        if (!user) return;
        const prod = getMyProducts(user).find(p => String(p.id) === String(productId));
        if (!prod) return;

        const ver = window.EbookHubAuth.getSellerVerification();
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
        document.getElementById("sellModalSubtitle").textContent = "Perbarui informasi, foto, atau harga produk Anda.";
        document.getElementById("sellSubmitBtn").textContent = "Simpan Perubahan";
        document.getElementById("sellStoreBadge").innerHTML = `
            <span class="badge-status badge-verified">${window.EbookHubAuth.VERIFIED_ICON_SVG} Toko Terverifikasi: ${esc(ver.storeName || user.name)}</span>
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

    /* ----------------------------------------------------------------------
       Edit Store Profile Modal (Termasuk Foto Profil / Avatar Bawaan)
    ---------------------------------------------------------------------- */
    function renderEditAvatarPicker(storeNameFallback) {
        const previewEl = document.getElementById("esAvatarPreview");
        const presetsEl = document.getElementById("esAvatarPresets");
        const nameForInitial = (document.getElementById("esStoreName")?.value || "").trim() || storeNameFallback || "Toko";

        if (previewEl) {
            const currentVal = editAvatarState.previewUrl || editAvatarState.value || "";
            if (window.EbookHubAuth?.renderSellerAvatarHtml) {
                previewEl.innerHTML = window.EbookHubAuth.renderSellerAvatarHtml(currentVal, nameForInitial);
            } else {
                previewEl.innerHTML = `<div class="seller-avatar-lg">${esc(nameForInitial.charAt(0).toUpperCase())}</div>`;
            }
        }

        if (presetsEl) {
            const presets = window.EbookHubAuth?.SELLER_AVATAR_PRESETS || [];
            const activeVal = editAvatarState.file ? "" : editAvatarState.value;
            presetsEl.innerHTML = presets.map(p => `
                <button type="button" class="seller-avatar-preset-btn ${activeVal === p.id ? "active" : ""}" data-avatar-preset="${esc(p.id)}" aria-label="Pilih avatar ${esc(p.label)}">
                    <div class="seller-avatar-preset-icon" style="background:${p.bg};">${p.svg}</div>
                    <span>${esc(p.label)}</span>
                </button>
            `).join("");

            presetsEl.querySelectorAll("[data-avatar-preset]").forEach(btn => {
                btn.addEventListener("click", () => {
                    if (editAvatarState.previewUrl && editAvatarState.previewUrl.startsWith("blob:")) {
                        URL.revokeObjectURL(editAvatarState.previewUrl);
                    }
                    editAvatarState = {
                        value: btn.dataset.avatarPreset,
                        file: null,
                        previewUrl: ""
                    };
                    renderEditAvatarPicker(storeNameFallback);
                });
            });
        }
    }

    function openEditStoreModal() {
        const user = window.EbookHubAuth?.getCurrentUser();
        if (!user) return;
        const ver = user.sellerVerification || {};

        if (editAvatarState.previewUrl && editAvatarState.previewUrl.startsWith("blob:")) {
            URL.revokeObjectURL(editAvatarState.previewUrl);
        }
        editAvatarState = {
            value: ver.avatarUrl || "",
            file: null,
            previewUrl: ""
        };
        const fileInput = document.getElementById("esAvatarFile");
        if (fileInput) fileInput.value = "";

        document.getElementById("esStoreName").value = ver.storeName || user.name || "";
        document.getElementById("esWhatsapp").value = ver.whatsapp || "";
        document.getElementById("esPortfolio").value = ver.portfolio || "";

        const catEl = document.getElementById("esCategory");
        if (catEl && ver.category && Array.from(catEl.options).some(o => o.value === ver.category)) {
            catEl.value = ver.category;
        } else if (catEl) {
            catEl.value = "Semua Kategori";
        }

        const bankEl = document.getElementById("esBankName");
        if (bankEl) {
            if (ver.bankName && Array.from(bankEl.options).some(o => o.value === ver.bankName)) {
                bankEl.value = ver.bankName;
            } else {
                bankEl.value = "";
            }
        }
        const bankAccEl = document.getElementById("esBankAccount");
        if (bankAccEl) bankAccEl.value = ver.bankAccount || "";
        const bankHolderEl = document.getElementById("esBankHolder");
        if (bankHolderEl) bankHolderEl.value = ver.bankHolder || user.name || "";

        renderEditAvatarPicker(ver.storeName || user.name || "Toko");
        document.getElementById("editStoreFormError").textContent = "";
        document.getElementById("editStoreModal")?.classList.add("open");
    }

    /* ----------------------------------------------------------------------
       Product Preview Modal
    ---------------------------------------------------------------------- */
    function openPreviewModal(productId) {
        const user = window.EbookHubAuth?.getCurrentUser();
        const p = getMyProducts(user).find(item => String(item.id) === String(productId));
        const modal = document.getElementById("sellerPreviewModal");
        const body = document.getElementById("sellerPreviewBody");
        if (!p || !modal || !body) return;

        const verSvg = window.EbookHubAuth?.VERIFIED_ICON_SVG || "";
        const disc = typeof getDiscountPercent === "function" ? getDiscountPercent(p.price, p.originalPrice) : 0;
        const gallery = (Array.isArray(p.images) && p.images.length ? p.images : [p.image]).map(u => safeUrl(u, true));

        body.innerHTML = `
            <div class="detail-modal-grid">
                <div>
                    <div class="detail-modal-img">
                        <img id="spMainImg" src="${esc(gallery[0])}" alt="${esc(p.title)}">
                    </div>
                    ${gallery.length > 1 ? `
                        <div class="detail-thumbs">
                            ${gallery.map((src, idx) => `
                                <button type="button" class="detail-thumb-btn ${idx === 0 ? "active" : ""}" data-sp-thumb="${esc(src)}" aria-label="Foto ${idx + 1}">
                                    <img src="${esc(src)}" alt="Foto ${idx + 1}">
                                </button>
                            `).join("")}
                        </div>
                    ` : ""}
                    <div class="detail-specs">
                        <div><span>Format</span><strong>${esc(p.format || p.type)}</strong></div>
                        <div><span>Tanggal Terbit</span><strong>${esc(formatDateId(p.published))}</strong></div>
                        <div><span>Penjual</span><strong style="display:inline-flex;align-items:center;gap:4px;">${esc(p.seller || "Toko Anda")} ${verSvg}</strong></div>
                        <div><span>Tautan File</span><button type="button" id="spOpenSecureFileBtn" style="color:var(--brand);font-weight:600;text-decoration:underline;">Buka Tautan (Terlindungi)</button></div>
                    </div>
                </div>
                <div>
                    <span class="section-kicker">${esc(p.category)}</span>
                    <h2 style="font-family:var(--font-serif);font-size:1.5rem;line-height:1.25;margin:6px 0 8px;">${esc(p.title)}</h2>
                    <div style="font-size:0.85rem;color:var(--muted);margin-bottom:14px;">
                        <strong style="color:var(--ink);">&#9733; ${Number(p.rating || 5).toFixed(1)}</strong> · ${Number(p.sales || 0).toLocaleString("id-ID")} terjual
                    </div>
                    <p class="product-detail-desc">${esc(p.description)}</p>
                    <div style="padding:14px 16px;background:var(--bg);border:1px solid var(--border);border-radius:var(--r-sm);margin-bottom:18px;display:flex;align-items:baseline;gap:10px;flex-wrap:wrap;">
                        <strong style="font-size:1.4rem;color:var(--ink);">${fmt(p.price)}</strong>
                        ${p.originalPrice > p.price ? `<span class="price-old">${fmt(p.originalPrice)}</span>` : ""}
                        ${disc > 0 ? `<span class="badge-discount">Hemat ${disc}%</span>` : ""}
                    </div>
                    <div style="display:flex;gap:10px;flex-wrap:wrap;">
                        <button type="button" class="btn btn-primary" id="spEditBtn">Edit Produk</button>
                        <a href="detail.html?slug=${encodeURIComponent(p.slug || p.id)}" class="btn btn-secondary">Lihat di Halaman Publik</a>
                    </div>
                </div>
            </div>
        `;

        body.querySelectorAll("[data-sp-thumb]").forEach(btn => {
            btn.addEventListener("click", () => {
                const mainImg = document.getElementById("spMainImg");
                if (mainImg) mainImg.src = btn.dataset.spThumb;
                body.querySelectorAll("[data-sp-thumb]").forEach(b => b.classList.remove("active"));
                btn.classList.add("active");
            });
        });

        body.querySelector("#spEditBtn")?.addEventListener("click", () => {
            modal.classList.remove("open");
            openEditProductModal(p.id);
        });
        body.querySelector("#spOpenSecureFileBtn")?.addEventListener("click", () => {
            if (typeof window.openSecureProductFile === "function") {
                window.openSecureProductFile(p.id, p.drive || null);
            }
        });

        modal.classList.add("open");
    }

    /* ----------------------------------------------------------------------
       Render Product List / Grid Section
    ---------------------------------------------------------------------- */
    function renderSellerProductsSection(myProducts, isVerified) {
        const container = document.getElementById("sellerProductsBody");
        const countBadge = document.getElementById("sellerProductsCountBadge");
        if (!container) return;

        const filtered = getFilteredMyProducts(myProducts);
        if (countBadge) {
            countBadge.textContent = `${filtered.length} dari ${myProducts.length} produk`;
        }

        if (!myProducts.length) {
            container.innerHTML = `
                <div class="seller-empty-products">
                    <div class="seller-empty-icon">
                        <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true">
                            <path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"></path>
                            <path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"></path>
                            <line x1="12" y1="8" x2="12" y2="14"></line>
                            <line x1="9" y1="11" x2="15" y2="11"></line>
                        </svg>
                    </div>
                    <h3>Belum ada produk yang diunggah</h3>
                    <p>${isVerified
                        ? "Mulai tambahkan e-book, template desain, worksheet, atau e-course pertama Anda agar tampil di katalog EbookHub."
                        : "Selesaikan verifikasi penjual terlebih dahulu untuk mulai mengunggah produk digital Anda di sini."
                    }</p>
                    <button type="button" class="btn btn-primary" id="spEmptyAddBtn">
                        ${isVerified ? "+ Tambah Produk Pertama" : "Ajukan Verifikasi Penjual"}
                    </button>
                </div>
            `;
            container.querySelector("#spEmptyAddBtn")?.addEventListener("click", () => {
                if (isVerified) openSellModal();
                else window.EbookHubAuth?.openSellerVerificationModal(() => renderSellerProfile());
            });
            return;
        }

        if (!filtered.length) {
            container.innerHTML = `
                <div class="seller-empty-products">
                    <h3>Tidak ada produk yang cocok</h3>
                    <p>Coba ubah kata kunci pencarian atau pilih kategori lain.</p>
                    <button type="button" class="btn btn-secondary btn-sm" id="spResetFilterBtn">Reset Filter</button>
                </div>
            `;
            container.querySelector("#spResetFilterBtn")?.addEventListener("click", () => {
                viewState.search = "";
                viewState.category = "Semua";
                viewState.sort = "newest";
                const searchEl = document.getElementById("sellerProdSearch");
                const catEl = document.getElementById("sellerProdCat");
                const sortEl = document.getElementById("sellerProdSort");
                if (searchEl) searchEl.value = "";
                if (catEl) catEl.value = "Semua";
                if (sortEl) sortEl.value = "newest";
                renderSellerProductsSection(myProducts, isVerified);
            });
            return;
        }

        if (viewState.layout === "grid") {
            container.innerHTML = `
                <div class="seller-products-grid">
                    ${filtered.map(p => {
                        const disc = typeof getDiscountPercent === "function" ? getDiscountPercent(p.price, p.originalPrice) : 0;
                        const photoCount = Array.isArray(p.images) ? p.images.length : 1;
                        const revenue = Number(p.sales || 0) * Number(p.price || 0);
                        return `
                        <article class="seller-grid-card">
                            <div class="seller-grid-thumb" data-preview-prod="${p.id}">
                                <img src="${esc(safeUrl(p.image, true))}" alt="${esc(p.title)}" width="400" height="400" loading="lazy" decoding="async">
                                <span class="badge-cat seller-grid-cat">${esc(p.category)}</span>
                                ${photoCount > 1 ? `<span class="seller-photo-count">${photoCount} foto</span>` : ""}
                            </div>
                            <div class="seller-grid-body">
                                <h4 class="seller-grid-title" data-preview-prod="${p.id}">${esc(p.title)}</h4>
                                <div class="seller-grid-meta">
                                    <span>${esc(p.type || p.format || "Produk Digital")}</span>
                                    <span>&middot;</span>
                                    <span>${esc(formatDateId(p.published))}</span>
                                </div>
                                <div class="seller-grid-price">
                                    <strong>${fmt(p.price)}</strong>
                                    ${p.originalPrice > p.price ? `<span class="price-old">${fmt(p.originalPrice)}</span>` : ""}
                                    ${disc > 0 ? `<span class="badge-discount">-${disc}%</span>` : ""}
                                </div>
                                <div class="seller-grid-stats">
                                    <span>&#9733; ${Number(p.rating || 5).toFixed(1)}</span>
                                    <span>${Number(p.sales || 0)} terjual</span>
                                    <span>${fmt(revenue)}</span>
                                </div>
                                <div class="seller-grid-actions">
                                    <button type="button" class="btn btn-secondary btn-sm" data-share-prod="${p.id}" title="Salin Link SEO Produk">Bagikan</button>
                                    <button type="button" class="btn btn-primary btn-sm" data-edit-prod="${p.id}">Edit</button>
                                    <button type="button" class="btn btn-danger-soft" data-delete-prod="${p.id}" title="Hapus Produk">Hapus</button>
                                </div>
                            </div>
                        </article>
                        `;
                    }).join("")}
                </div>
            `;
        } else {
            container.innerHTML = `
                <div class="seller-products-table-wrap">
                    <div class="seller-list-head" aria-hidden="true">
                        <span>Produk</span>
                        <span>Harga</span>
                        <span>Performa</span>
                        <span style="text-align:right;">Aksi</span>
                    </div>
                    <div class="seller-products-list">
                        ${filtered.map(p => {
                            const disc = typeof getDiscountPercent === "function" ? getDiscountPercent(p.price, p.originalPrice) : 0;
                            const photoCount = Array.isArray(p.images) ? p.images.length : 1;
                            const revenue = Number(p.sales || 0) * Number(p.price || 0);
                            return `
                            <article class="seller-product-row">
                                <div class="seller-prod-main">
                                    <div class="seller-prod-thumb" data-preview-prod="${p.id}">
                                        <img src="${esc(safeUrl(p.image, true))}" alt="${esc(p.title)}" width="400" height="400" loading="lazy" decoding="async">
                                        ${photoCount > 1 ? `<span class="seller-photo-count">${photoCount}</span>` : ""}
                                    </div>
                                    <div class="seller-prod-info">
                                        <div class="seller-prod-tags">
                                            <span class="seller-cat-tag">${esc(p.category)}</span>
                                            <span class="seller-format-tag">${esc(p.type || p.format || "Digital")}</span>
                                            <span class="seller-date-tag">Diunggah ${esc(formatDateId(p.published))}</span>
                                        </div>
                                        <h4 class="seller-prod-title" data-preview-prod="${p.id}">${esc(p.title)}</h4>
                                        <p class="seller-prod-excerpt">${esc((p.description || "").slice(0, 110))}${(p.description || "").length > 110 ? "..." : ""}</p>
                                    </div>
                                </div>

                                <div class="seller-prod-price-col">
                                    <strong class="seller-prod-price">${fmt(p.price)}</strong>
                                    ${p.originalPrice > p.price
                                        ? `<div class="seller-prod-old-wrap"><span class="price-old">${fmt(p.originalPrice)}</span>${disc > 0 ? `<span class="badge-discount">-${disc}%</span>` : ""}</div>`
                                        : `<span class="seller-prod-sub">Harga normal</span>`
                                    }
                                </div>

                                <div class="seller-prod-stats-col">
                                    <div class="seller-prod-stat-line">
                                        <span class="seller-star">&#9733; ${Number(p.rating || 5).toFixed(1)}</span>
                                        <span>&middot;</span>
                                        <strong>${Number(p.sales || 0)} terjual</strong>
                                    </div>
                                    <div class="seller-prod-revenue">Omzet: <strong>${fmt(revenue)}</strong></div>
                                </div>

                                <div class="seller-prod-actions">
                                    <button type="button" class="btn btn-ghost btn-sm" data-share-prod="${p.id}" title="Salin Link SEO Produk">Bagikan</button>
                                    <button type="button" class="btn btn-secondary btn-sm" data-edit-prod="${p.id}">Edit</button>
                                    <button type="button" class="btn btn-danger-soft" data-delete-prod="${p.id}">Hapus</button>
                                </div>
                            </article>
                            `;
                        }).join("")}
                    </div>
                </div>
            `;
        }

        // Bind row/card actions
        container.querySelectorAll("[data-preview-prod]").forEach(el => {
            el.addEventListener("click", () => openPreviewModal(el.dataset.previewProd));
        });
        container.querySelectorAll("[data-share-prod]").forEach(btn => {
            btn.addEventListener("click", () => {
                const prod = myProducts.find(p => String(p.id) === String(btn.dataset.shareProd));
                if (prod && typeof window.shareProductLink === "function") {
                    window.shareProductLink(prod);
                }
            });
        });
        container.querySelectorAll("[data-edit-prod]").forEach(btn => {
            btn.addEventListener("click", () => openEditProductModal(btn.dataset.editProd));
        });
        container.querySelectorAll("[data-delete-prod]").forEach(btn => {
            btn.addEventListener("click", async () => {
                const id = String(btn.dataset.deleteProd);
                if (!confirm("Hapus produk ini secara permanen dari katalog EbookHub?")) return;
                btn.disabled = true;
                btn.textContent = "...";
                try {
                    if (typeof window.deleteProductFromSupabase === "function") {
                        await window.deleteProductFromSupabase(id);
                    }
                    window.EbookHubAuth?.showToast("Produk berhasil dihapus dari katalog.", "info");
                    renderSellerProfile();
                } catch (err) {
                    window.EbookHubAuth?.showToast("Gagal menghapus produk: " + err.message, "error");
                    btn.disabled = false;
                    btn.textContent = "Hapus";
                }
            });
        });
    }

    /* ----------------------------------------------------------------------
       Render Main Seller Profile Page
    ---------------------------------------------------------------------- */
    function renderSellerProfile() {
        const root = document.getElementById("sellerProfileRoot");
        if (!root) return;

        const user = window.EbookHubAuth?.getCurrentUser();
        const verSvg = window.EbookHubAuth?.VERIFIED_ICON_SVG || "";

        // Guest View (Belum Login)
        if (!user) {
            root.innerHTML = `
                <section class="seller-guest-card">
                    <span class="section-kicker">Profil Penjual EbookHub</span>
                    <h1>Kelola Toko &amp; Produk Digital Anda di Satu Tempat</h1>
                    <p>Masuk ke akun EbookHub untuk melihat profil penjual, menambahkan produk baru yang ingin dijual, dan memantau seluruh daftar produk yang sudah Anda unggah dengan rapi.</p>
                    <div class="seller-guest-actions">
                        <button type="button" class="btn btn-primary btn-lg" id="spGuestLoginBtn">Masuk ke Akun</button>
                        <button type="button" class="btn btn-secondary btn-lg" id="spGuestRegisterBtn">Daftar Akun Baru</button>
                    </div>
                </section>
            `;
            root.querySelector("#spGuestLoginBtn")?.addEventListener("click", () => {
                window.EbookHubAuth?.openAuthModal("login", () => renderSellerProfile());
            });
            root.querySelector("#spGuestRegisterBtn")?.addEventListener("click", () => {
                window.EbookHubAuth?.openAuthModal("register", () => renderSellerProfile());
            });
            return;
        }

        const ver = user.sellerVerification || { status: "unverified" };
        const isVerified = ver.status === "verified";
        const isPending = ver.status === "pending";
        const storeName = ver.storeName || user.name || "Toko Saya";
        const storeInitial = storeName.trim().charAt(0).toUpperCase() || "T";
        const myProducts = getMyProducts(user);

        const totalSales = myProducts.reduce((sum, p) => sum + Number(p.sales || 0), 0);
        const totalRevenue = myProducts.reduce((sum, p) => sum + (Number(p.sales || 0) * Number(p.price || 0)), 0);
        const avgRating = myProducts.length
            ? (myProducts.reduce((sum, p) => sum + Number(p.rating || 5), 0) / myProducts.length).toFixed(1)
            : "5.0";

        const statusBadgeHtml = isVerified
            ? `<span class="badge-status badge-verified">${verSvg} Penjual Terverifikasi</span>`
            : isPending
                ? `<span class="badge-status badge-pending">Verifikasi Sedang Ditinjau</span>`
                : `<span class="badge-status badge-unverified">Belum Terverifikasi</span>`;

        root.innerHTML = `
            <!-- Seller Profile Header Card -->
            <section class="seller-profile-card has-banner">
                <div class="store-banner-strip" aria-hidden="true"></div>
                <div class="seller-profile-inner">
                <div class="seller-profile-top">
                    <div class="seller-identity">
                        ${window.EbookHubAuth?.renderSellerAvatarHtml
                            ? window.EbookHubAuth.renderSellerAvatarHtml(ver.avatarUrl, storeName)
                            : `<div class="seller-avatar-lg" aria-hidden="true">${esc(storeInitial)}</div>`}
                        <div class="seller-identity-text">
                            <div class="seller-title-row">
                                <h1>${esc(storeName)}</h1>
                                ${statusBadgeHtml}
                            </div>
                            <p class="seller-owner-sub">
                                Pemilik: <strong>${esc(user.name)}</strong> &middot; ${esc(user.email)}
                            </p>
                            <div class="seller-meta-chips">
                                <span>
                                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z"></path><line x1="7" y1="7" x2="7.01" y2="7"></line></svg>
                                    Kategori: <strong>${esc(ver.category || "Semua Kategori")}</strong>
                                </span>
                                ${ver.whatsapp ? `
                                    <span>
                                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.127.96.361 1.903.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.907.339 1.85.573 2.81.7A2 2 0 0 1 22 16.92z"></path></svg>
                                        ${esc(ver.whatsapp)}
                                    </span>
                                ` : ""}
                                ${ver.bankName ? `
                                    <span>
                                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><rect x="2" y="5" width="20" height="14" rx="2"></rect><line x1="2" y1="10" x2="22" y2="10"></line></svg>
                                        ${esc(ver.bankName)} &middot; ${esc(maskAccount(ver.bankAccount))}
                                    </span>
                                ` : ""}
                                ${ver.portfolio ? `
                                    <a href="${esc(safeUrl(ver.portfolio))}" target="_blank" rel="noopener noreferrer" class="seller-portfolio-link">
                                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"></path><polyline points="15 3 21 3 21 9"></polyline><line x1="10" y1="14" x2="21" y2="3"></line></svg>
                                        Portofolio
                                    </a>
                                ` : ""}
                            </div>
                        </div>
                    </div>

                    <div class="seller-profile-actions">
                        <button type="button" class="btn btn-primary" id="spAddProductBtn">
                            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" aria-hidden="true"><line x1="12" y1="5" x2="12" y2="19"></line><line x1="5" y1="12" x2="19" y2="12"></line></svg>
                            Tambah Produk
                        </button>
                        <button type="button" class="btn btn-secondary" id="spEditStoreBtn">Edit Profil Toko</button>
                        <a href="store.html?seller=${encodeURIComponent(user.id)}" class="btn btn-ghost">Toko Publik &#8599;</a>
                        ${!isVerified ? `
                            <button type="button" class="btn btn-ghost" id="spVerifyStatusBtn">
                                ${isPending ? "Cek Status Verifikasi" : "Verifikasi Penjual"}
                            </button>
                        ` : ""}
                    </div>
                </div>

                <!-- 4-Card KPI Strip -->
                <div class="seller-kpi-grid">
                    <div class="seller-kpi-card">
                        <span>Produk Diunggah</span>
                        <strong>${myProducts.length}</strong>
                    </div>
                    <div class="seller-kpi-card">
                        <span>Total Terjual</span>
                        <strong>${totalSales.toLocaleString("id-ID")}</strong>
                    </div>
                    <div class="seller-kpi-card">
                        <span>Estimasi Pendapatan</span>
                        <strong>${fmt(totalRevenue)}</strong>
                    </div>
                    <div class="seller-kpi-card">
                        <span>Rata-rata Rating</span>
                        <strong>&#9733; ${avgRating}</strong>
                    </div>
                </div>
                </div>
            </section>

            ${!isVerified ? `
                <section class="seller-notice-banner ${isPending ? "is-pending" : ""}">
                    <div>
                        <strong>${isPending ? "Pengajuan verifikasi penjual Anda sedang ditinjau admin." : "Lengkapi verifikasi penjual untuk mulai menerbitkan produk."}</strong>
                        <p>${isPending
                            ? "Setelah disetujui admin, tombol Tambah Produk akan langsung aktif dan produk Anda tampil di katalog dengan lencana terverifikasi."
                            : "Isi profil toko, nomor WhatsApp aktif, rekening pencairan dana, dan kode OTP 6 digit."
                        }</p>
                    </div>
                    <button type="button" class="btn btn-primary btn-sm" id="spBannerVerifyBtn">
                        ${isPending ? "Lihat Status Verifikasi" : "Ajukan Verifikasi Sekarang"}
                    </button>
                </section>
            ` : ""}

            ${isVerified ? `
                <!-- Saldo Penjual & Penarikan Dana (Payout) -->
                <section class="seller-products-panel" id="sellerPayoutPanel" style="margin-bottom:14px;">
                    <div class="seller-products-header" style="margin-bottom:12px;">
                        <div>
                            <span class="section-kicker">Keuangan Toko</span>
                            <h2>Saldo &amp; Penarikan Dana</h2>
                        </div>
                        <span class="seller-count-pill">Potongan Platform 5%</span>
                    </div>
                    <div id="sellerPayoutBody">
                        <p style="font-size:0.86rem;color:var(--muted);">Memuat ringkasan saldo penjual...</p>
                    </div>
                </section>
            ` : ""}

            <!-- Daftar Produk yang Sudah Diunggah -->
            <section class="seller-products-panel">
                <div class="seller-products-header">
                    <div>
                        <span class="section-kicker">Etalase Toko</span>
                        <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">
                            <h2>Daftar Produk yang Sudah Diunggah</h2>
                            <span class="seller-count-pill" id="sellerProductsCountBadge">${myProducts.length} produk</span>
                        </div>
                    </div>

                    <div class="seller-products-toolbar">
                        <div class="catalog-search-inline">
                            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
                                <circle cx="11" cy="11" r="8"></circle>
                                <line x1="21" y1="21" x2="16.65" y2="16.65"></line>
                            </svg>
                            <input type="search" id="sellerProdSearch" placeholder="Cari produk Anda..." value="${esc(viewState.search)}">
                        </div>

                        <select id="sellerProdCat" class="sort-select" aria-label="Filter kategori produk">
                            <option value="Semua">Semua Kategori</option>
                            <option value="Bisnis">Bisnis</option>
                            <option value="Produktivitas">Produktivitas</option>
                            <option value="Worksheet">Worksheet</option>
                            <option value="Template Desain">Template Desain</option>
                            <option value="E-Course">E-Course</option>
                            <option value="Programming & AI">Programming &amp; AI</option>
                        </select>

                        <select id="sellerProdSort" class="sort-select" aria-label="Urutkan produk">
                            <option value="newest">Terbaru</option>
                            <option value="bestseller">Terlaris</option>
                            <option value="revenue">Omzet Tertinggi</option>
                            <option value="price-desc">Harga Tertinggi</option>
                            <option value="price-asc">Harga Terendah</option>
                        </select>

                        <div class="seller-view-toggle" role="group" aria-label="Mode tampilan">
                            <button type="button" class="view-toggle-btn ${viewState.layout === "list" ? "active" : ""}" data-layout="list" title="Tampilan Daftar Rapi" aria-label="Tampilan Daftar">
                                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
                                    <line x1="8" y1="6" x2="21" y2="6"></line>
                                    <line x1="8" y1="12" x2="21" y2="12"></line>
                                    <line x1="8" y1="18" x2="21" y2="18"></line>
                                    <line x1="3" y1="6" x2="3.01" y2="6"></line>
                                    <line x1="3" y1="12" x2="3.01" y2="12"></line>
                                    <line x1="3" y1="18" x2="3.01" y2="18"></line>
                                </svg>
                            </button>
                            <button type="button" class="view-toggle-btn ${viewState.layout === "grid" ? "active" : ""}" data-layout="grid" title="Tampilan Kartu" aria-label="Tampilan Kartu">
                                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
                                    <rect x="3" y="3" width="7" height="7"></rect>
                                    <rect x="14" y="3" width="7" height="7"></rect>
                                    <rect x="14" y="14" width="7" height="7"></rect>
                                    <rect x="3" y="14" width="7" height="7"></rect>
                                </svg>
                            </button>
                        </div>
                    </div>
                </div>

                <div id="sellerProductsBody"></div>
            </section>
        `;

        // Sync select values
        const catSelect = root.querySelector("#sellerProdCat");
        const sortSelect = root.querySelector("#sellerProdSort");
        if (catSelect) catSelect.value = viewState.category;
        if (sortSelect) sortSelect.value = viewState.sort;

        // Bind header actions
        root.querySelector("#spAddProductBtn")?.addEventListener("click", () => openSellModal(viewState.category));
        root.querySelector("#spEditStoreBtn")?.addEventListener("click", openEditStoreModal);

        const openVerify = () => window.EbookHubAuth?.openSellerVerificationModal(() => renderSellerProfile());
        root.querySelector("#spVerifyStatusBtn")?.addEventListener("click", openVerify);
        root.querySelector("#spBannerVerifyBtn")?.addEventListener("click", openVerify);

        // Bind filter & layout controls
        root.querySelector("#sellerProdSearch")?.addEventListener("input", e => {
            viewState.search = e.target.value;
            renderSellerProductsSection(myProducts, isVerified);
        });
        catSelect?.addEventListener("change", e => {
            viewState.category = e.target.value;
            renderSellerProductsSection(myProducts, isVerified);
        });
        sortSelect?.addEventListener("change", e => {
            viewState.sort = e.target.value;
            renderSellerProductsSection(myProducts, isVerified);
        });
        root.querySelectorAll("[data-layout]").forEach(btn => {
            btn.addEventListener("click", () => {
                viewState.layout = btn.dataset.layout;
                root.querySelectorAll("[data-layout]").forEach(b => b.classList.toggle("active", b.dataset.layout === viewState.layout));
                renderSellerProductsSection(myProducts, isVerified);
            });
        });

        renderSellerProductsSection(myProducts, isVerified);
        if (isVerified) {
            loadSellerPayoutSection(user, ver);
        }
    }

    const MIN_PAYOUT_AMOUNT = 25000;

    function showPayoutNoticeModal({
        title,
        message,
        variant = "warn",
        liveBalance = 0,
        requestedAmount = null,
        showProgress = false,
        customRows = null,
        primaryLabel = "Mengerti",
        onPrimary = null,
        secondaryLabel = "",
        onSecondary = null
    }) {
        const modal = document.getElementById("payoutNoticeModal");
        const body = document.getElementById("payoutNoticeBody");
        if (!modal || !body) {
            window.EbookHubAuth?.showToast(message || title, "info");
            return;
        }

        const safeBalance = Math.max(0, Number(liveBalance || 0));
        const shortfall = Math.max(0, MIN_PAYOUT_AMOUNT - safeBalance);
        const progressPct = Math.min(100, Math.round((safeBalance / MIN_PAYOUT_AMOUNT) * 100));

        const iconSvg = variant === "confirm"
            ? `<svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                    <path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"></path>
                    <polyline points="22 4 12 14.01 9 11.01"></polyline>
               </svg>`
            : `<svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                    <rect x="2" y="5" width="20" height="14" rx="2"></rect>
                    <line x1="2" y1="10" x2="22" y2="10"></line>
                    <circle cx="17" cy="15" r="1.5"></circle>
               </svg>`;

        const cardRowsHtml = Array.isArray(customRows) && customRows.length
            ? customRows.map(row => `
                <div class="payout-notice-row ${row.tone ? `is-${row.tone}` : ""}">
                    <span>${esc(row.label)}</span>
                    <strong>${esc(row.value)}</strong>
                </div>
            `).join("")
            : `
                <div class="payout-notice-row">
                    <span>Minimal Penarikan</span>
                    <strong>${fmt(MIN_PAYOUT_AMOUNT)}</strong>
                </div>
                <div class="payout-notice-row is-highlight">
                    <span>Saldo Saat Ini (Realtime)</span>
                    <strong>${fmt(safeBalance)}</strong>
                </div>
                ${requestedAmount !== null && requestedAmount > 0 ? `
                    <div class="payout-notice-row">
                        <span>Nominal Diajukan</span>
                        <strong>${fmt(requestedAmount)}</strong>
                    </div>
                ` : ""}
                ${showProgress && shortfall > 0 ? `
                    <div class="payout-notice-row is-warn">
                        <span>Kekurangan Saldo</span>
                        <strong>${fmt(shortfall)}</strong>
                    </div>
                    <div class="payout-progress-wrap">
                        <div class="payout-progress-label">
                            <span>Progres menuju batas pencairan</span>
                            <strong>${progressPct}%</strong>
                        </div>
                        <div class="payout-progress-track">
                            <div class="payout-progress-fill" style="width:${progressPct}%;"></div>
                        </div>
                    </div>
                ` : ""}
            `;

        body.innerHTML = `
            <div class="payout-notice-head">
                <div class="payout-notice-icon ${variant === "confirm" ? "is-confirm" : ""}" aria-hidden="true">
                    ${iconSvg}
                </div>
                <h3 id="payoutNoticeTitle">${esc(title)}</h3>
                <p>${esc(message)}</p>
            </div>

            <div class="payout-notice-card">
                ${cardRowsHtml}
            </div>

            <div class="payout-notice-actions">
                ${secondaryLabel ? `<button type="button" class="btn btn-secondary" id="payoutNoticeSecondaryBtn">${esc(secondaryLabel)}</button>` : ""}
                <button type="button" class="btn btn-primary" id="payoutNoticePrimaryBtn">${esc(primaryLabel)}</button>
            </div>
        `;

        const closeModal = () => modal.classList.remove("open");
        body.querySelector("#payoutNoticePrimaryBtn")?.addEventListener("click", () => {
            closeModal();
            if (typeof onPrimary === "function") onPrimary();
        });
        body.querySelector("#payoutNoticeSecondaryBtn")?.addEventListener("click", () => {
            closeModal();
            if (typeof onSecondary === "function") onSecondary();
        });

        modal.classList.add("open");
    }

    async function loadSellerPayoutSection(user, ver) {
        const body = document.getElementById("sellerPayoutBody");
        if (!body || !window.sb) return;

        const seq = ++payoutLoadSeq;
        const latestVer = window.EbookHubAuth?.getSellerVerification?.() || ver || {};

        try {
            const [balRes, reqRes, salesRes] = await Promise.all([
                window.sb.rpc("get_seller_balance"),
                window.sb
                    .from("payout_requests")
                    .select("*")
                    .eq("seller_id", user.id)
                    .order("created_at", { ascending: false })
                    .limit(15),
                window.sb.rpc("get_seller_sales_history", { p_limit: 15 })
            ]);

            if (seq !== payoutLoadSeq) return;

            if (balRes.error) {
                const errMsg = String(balRes.error.message || "");
                const isMissingRpc =
                    balRes.error.code === "PGRST202" ||
                    balRes.error.code === "42883" ||
                    /get_seller_balance/i.test(errMsg);
                body.innerHTML = isMissingRpc
                    ? `<p style="font-size:0.85rem;color:var(--muted);">Fitur saldo penjual akan aktif setelah menjalankan <code>supabase/schema.sql</code> terbaru di Supabase SQL Editor.</p>`
                    : `<div style="display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;">
                           <p style="font-size:0.85rem;color:var(--muted);margin:0;">Gagal memuat ringkasan saldo: ${esc(errMsg || "Terjadi kesalahan jaringan.")}</p>
                           <button type="button" class="btn btn-secondary btn-sm" id="retryPayoutLoadBtn">Coba Lagi</button>
                       </div>`;
                body.querySelector("#retryPayoutLoadBtn")?.addEventListener("click", () => {
                    body.innerHTML = `<p style="font-size:0.86rem;color:var(--muted);">Memuat ringkasan saldo penjual...</p>`;
                    loadSellerPayoutSection(user, latestVer);
                });
                return;
            }

            const bal = balRes.data || {};
            const payouts = reqRes.error ? [] : (reqRes.data || []);
            const salesHistory = (!salesRes.error && Array.isArray(salesRes.data)) ? salesRes.data : [];
            const salesHistoryUnavailable = Boolean(salesRes.error);
            const grossSales = Number(bal.gross_sales || 0);
            const netEarnings = Number(bal.net_earnings || 0);
            const pendingPayout = Number(bal.pending_payout || 0);
            const totalPaidOut = Number(bal.total_paid_out || 0);
            const paidItemsCount = Number(bal.paid_items_count || 0);
            const available = Number(bal.available_balance || 0);
            const hasBank = Boolean(
                String(latestVer.bankName || "").trim() &&
                String(latestVer.bankAccount || "").trim() &&
                String(latestVer.bankHolder || "").trim()
            );
            const canWithdraw = available >= MIN_PAYOUT_AMOUNT && hasBank;

            const renderPayoutsList = () => {
                if (reqRes.error) {
                    return `<p style="font-size:0.82rem;color:var(--muted);margin:0;">Riwayat penarikan tidak dapat dimuat saat ini (${esc(reqRes.error.message)}).</p>`;
                }
                if (!payouts.length) {
                    return `<p style="font-size:0.83rem;color:var(--muted);margin:0;">Belum ada riwayat penarikan dana.</p>`;
                }
                return `
                    <div style="display:flex;flex-direction:column;gap:8px;">
                        ${payouts.map(pr => {
                            const badge = pr.status === "paid"
                                ? `<span class="badge-status badge-verified">Sudah Ditransfer</span>`
                                : pr.status === "rejected"
                                    ? `<span class="badge-status badge-unverified">Ditolak</span>`
                                    : pr.status === "cancelled"
                                        ? `<span class="badge-status badge-unverified">Dibatalkan</span>`
                                        : `<span class="badge-status badge-pending">Menunggu Proses Admin</span>`;
                            const processedText = pr.processed_at
                                ? ` &middot; ${pr.status === "paid" ? "Ditransfer" : pr.status === "cancelled" ? "Dibatalkan" : "Diproses"} ${esc(formatDateId(pr.processed_at))}`
                                : "";
                            return `
                            <div class="account-list-item" style="padding:10px 14px;">
                                <div>
                                    <strong style="font-size:0.92rem;">${fmt(pr.amount)}</strong>
                                    <div style="font-size:0.78rem;color:var(--muted);">
                                        ${esc(pr.bank_name)} &middot; ${esc(maskAccount(pr.bank_account))} &middot; Diajukan ${esc(formatDateId(pr.created_at))}${processedText}
                                        ${pr.admin_note ? ` &middot; Catatan: ${esc(pr.admin_note)}` : ""}
                                    </div>
                                </div>
                                <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                                    ${badge}
                                    ${pr.status === "pending" ? `<button type="button" class="btn btn-danger-soft btn-sm" data-cancel-payout="${pr.id}" data-cancel-amount="${pr.amount}">Batalkan</button>` : ""}
                                </div>
                            </div>
                            `;
                        }).join("")}
                    </div>
                `;
            };

            const renderSalesList = () => {
                if (salesHistoryUnavailable) {
                    return `<p style="font-size:0.82rem;color:var(--muted);margin:0;">Mutasi penjualan akan tampil setelah menjalankan patch SQL terbaru di Supabase SQL Editor.</p>`;
                }
                if (!salesHistory.length) {
                    return `<p style="font-size:0.83rem;color:var(--muted);margin:0;">Belum ada transaksi penjualan lunas.</p>`;
                }
                return `
                    <div style="display:flex;flex-direction:column;gap:8px;">
                        ${salesHistory.map(item => `
                            <div class="account-list-item" style="padding:10px 14px;">
                                <div style="min-width:0;">
                                    <strong style="font-size:0.88rem;display:block;">${esc(item.product_title)}</strong>
                                    <div style="font-size:0.77rem;color:var(--muted);">
                                        ${esc(formatDateId(item.paid_at))} &middot; Pembeli: ${esc(item.buyer_name)} &middot; Harga ${fmt(item.gross_amount)} &minus; Fee 5% (${fmt(item.platform_fee)})
                                    </div>
                                </div>
                                <strong style="font-size:0.92rem;color:var(--brand);white-space:nowrap;">+${fmt(item.net_amount)}</strong>
                            </div>
                        `).join("")}
                    </div>
                `;
            };

            body.innerHTML = `
                <div class="seller-kpi-grid" style="margin-top:0;margin-bottom:12px;">
                    <div class="seller-kpi-card">
                        <span>Penjualan Lunas (Gross)</span>
                        <strong>${fmt(grossSales)}</strong>
                        ${paidItemsCount > 0 ? `<small style="font-size:0.74rem;color:var(--muted);">${paidItemsCount} item terjual lunas</small>` : ""}
                    </div>
                    <div class="seller-kpi-card">
                        <span>Pendapatan Bersih (95%)</span>
                        <strong>${fmt(netEarnings)}</strong>
                        <small style="font-size:0.74rem;color:var(--muted);">Potongan platform ${Number(bal.platform_fee_percent || 5)}%</small>
                    </div>
                    <div class="seller-kpi-card">
                        <span>Diproses / Sudah Cair</span>
                        <strong>${fmt(pendingPayout + totalPaidOut)}</strong>
                        <small style="font-size:0.74rem;color:var(--muted);">Diproses: ${fmt(pendingPayout)} &middot; Cair: ${fmt(totalPaidOut)}</small>
                    </div>
                    <div class="seller-kpi-card" style="border-color:var(--brand);background:var(--brand-soft);">
                        <span>Saldo Siap Cair</span>
                        <strong style="color:var(--brand);">${fmt(available)}</strong>
                        <small style="font-size:0.74rem;color:var(--muted);">${available >= MIN_PAYOUT_AMOUNT ? "Siap diajukan pencairan" : "Minimal pencairan Rp 25.000"}</small>
                    </div>
                </div>

                <form id="sellerPayoutForm" class="payout-request-bar" novalidate>
                    <div style="flex:1;min-width:220px;">
                        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:4px;">
                            <label for="payoutAmountInput" style="font-size:0.8rem;font-weight:600;margin:0;">Nominal Penarikan (Min. Rp 25.000)</label>
                            ${canWithdraw ? `<button type="button" id="payoutFillMaxBtn" style="background:none;border:none;padding:0;font-size:0.78rem;font-weight:600;color:var(--brand);cursor:pointer;text-decoration:underline;">Tarik Semua (${fmt(available)})</button>` : ""}
                        </div>
                        <input type="number" id="payoutAmountInput" class="form-control" min="25000" step="1" inputmode="numeric" placeholder="Contoh: 25000">
                        <span class="form-hint">
                            ${hasBank
                                ? `Rekening tujuan: <strong>${esc(latestVer.bankName)}</strong> &middot; ${esc(maskAccount(latestVer.bankAccount))} (${esc(latestVer.bankHolder)}) &middot; <button type="button" id="payoutEditBankBtn" style="background:none;border:none;padding:0;color:var(--brand);font:inherit;font-weight:600;cursor:pointer;text-decoration:underline;">Ubah Rekening</button>`
                                : `Data rekening pencairan belum lengkap. <button type="button" id="payoutEditBankBtn" style="background:none;border:none;padding:0;color:var(--brand);font:inherit;font-weight:600;cursor:pointer;text-decoration:underline;">Lengkapi di Edit Profil Toko</button>`}
                        </span>
                    </div>
                    <button type="submit" class="btn btn-primary" id="payoutSubmitBtn">
                        Ajukan Penarikan
                    </button>
                </form>
                <div class="form-error" id="payoutFormError" style="margin-top:6px;"></div>

                <div class="payout-history-box">
                    <div class="payout-history-tabs" role="tablist">
                        <button type="button" class="payout-tab-btn ${payoutHistoryTab === "payouts" ? "active" : ""}" data-payout-tab="payouts">
                            Riwayat Penarikan (${payouts.length})
                        </button>
                        <button type="button" class="payout-tab-btn ${payoutHistoryTab === "sales" ? "active" : ""}" data-payout-tab="sales">
                            Mutasi Penjualan (${salesHistory.length})
                        </button>
                    </div>
                    <div id="payoutHistoryContent">
                        ${payoutHistoryTab === "sales" ? renderSalesList() : renderPayoutsList()}
                    </div>
                </div>
            `;

            const bindCancelButtons = () => {
                body.querySelectorAll("[data-cancel-payout]").forEach(btn => {
                    btn.addEventListener("click", () => {
                        const payoutId = btn.dataset.cancelPayout;
                        const cancelAmt = Number(btn.dataset.cancelAmount || 0);
                        showPayoutNoticeModal({
                            title: "Batalkan Penarikan Dana?",
                            message: "Dana yang dibatalkan akan langsung kembali ke Saldo Siap Cair Anda.",
                            variant: "warn",
                            customRows: [
                                { label: "Nominal Penarikan", value: fmt(cancelAmt), tone: "highlight" },
                                { label: "Status Saat Ini", value: "Menunggu Proses Admin" }
                            ],
                            primaryLabel: "Ya, Batalkan",
                            secondaryLabel: "Kembali",
                            onPrimary: async () => {
                                btn.disabled = true;
                                btn.textContent = "...";
                                const { error } = await window.sb.rpc("cancel_seller_payout", { p_payout_id: payoutId });
                                if (error) {
                                    window.EbookHubAuth?.showToast("Gagal membatalkan penarikan: " + error.message, "error");
                                    btn.disabled = false;
                                    btn.textContent = "Batalkan";
                                    return;
                                }
                                window.EbookHubAuth?.showToast("Permintaan penarikan dibatalkan. Saldo dikembalikan.", "info");
                                loadSellerPayoutSection(user, window.EbookHubAuth?.getSellerVerification?.() || latestVer);
                            }
                        });
                    });
                });
            };

            bindCancelButtons();

            body.querySelectorAll("[data-payout-tab]").forEach(tabBtn => {
                tabBtn.addEventListener("click", () => {
                    payoutHistoryTab = tabBtn.dataset.payoutTab;
                    body.querySelectorAll("[data-payout-tab]").forEach(b => b.classList.toggle("active", b.dataset.payoutTab === payoutHistoryTab));
                    const contentEl = body.querySelector("#payoutHistoryContent");
                    if (contentEl) {
                        contentEl.innerHTML = payoutHistoryTab === "sales" ? renderSalesList() : renderPayoutsList();
                        bindCancelButtons();
                    }
                });
            });

            body.querySelector("#payoutEditBankBtn")?.addEventListener("click", () => {
                openEditStoreModal();
                setTimeout(() => document.getElementById("esBankName")?.focus(), 80);
            });

            body.querySelector("#payoutFillMaxBtn")?.addEventListener("click", () => {
                const amtEl = body.querySelector("#payoutAmountInput");
                if (amtEl) {
                    amtEl.value = String(Math.floor(available));
                    amtEl.focus();
                }
            });

            body.querySelector("#sellerPayoutForm")?.addEventListener("submit", async e => {
                e.preventDefault();
                const errEl = body.querySelector("#payoutFormError");
                const amtEl = body.querySelector("#payoutAmountInput");
                const submitBtn = body.querySelector("#payoutSubmitBtn");
                errEl.textContent = "";

                const rawVal = String(amtEl.value || "").trim();
                const amount = Math.floor(Number(rawVal || 0));

                submitBtn.disabled = true;
                submitBtn.textContent = "Memeriksa saldo...";

                // Ambil saldo realtime terbaru dari Supabase
                let liveAvailable = available;
                try {
                    const liveRes = await window.sb.rpc("get_seller_balance");
                    if (!liveRes.error && liveRes.data) {
                        liveAvailable = Number(liveRes.data.available_balance || 0);
                    }
                } catch (_) {
                    // fallback ke saldo terakhir yang dimuat
                }

                const resetSubmitBtn = () => {
                    submitBtn.disabled = false;
                    submitBtn.textContent = "Ajukan Penarikan";
                };

                if (liveAvailable < MIN_PAYOUT_AMOUNT) {
                    resetSubmitBtn();
                    showPayoutNoticeModal({
                        title: "Saldo Belum Mencukupi",
                        message: `Minimal penarikan Rp 25.000. Saldo saat ini ${fmt(liveAvailable)}.`,
                        liveBalance: liveAvailable,
                        requestedAmount: amount > 0 ? amount : null,
                        showProgress: true,
                        primaryLabel: "Mengerti"
                    });
                    if (liveAvailable !== available) {
                        loadSellerPayoutSection(user, window.EbookHubAuth?.getSellerVerification?.() || latestVer);
                    }
                    return;
                }

                if (!hasBank) {
                    resetSubmitBtn();
                    showPayoutNoticeModal({
                        title: "Rekening Belum Lengkap",
                        message: "Lengkapi data rekening bank atau e-wallet di Edit Profil Toko sebelum mengajukan penarikan.",
                        liveBalance: liveAvailable,
                        primaryLabel: "Lengkapi Rekening",
                        onPrimary: () => {
                            openEditStoreModal();
                            setTimeout(() => document.getElementById("esBankName")?.focus(), 80);
                        },
                        secondaryLabel: "Nanti Saja"
                    });
                    return;
                }

                if (!rawVal || !Number.isFinite(amount) || amount < MIN_PAYOUT_AMOUNT) {
                    resetSubmitBtn();
                    showPayoutNoticeModal({
                        title: "Nominal Minimal Rp 25.000",
                        message: `Minimal penarikan Rp 25.000. Saldo saat ini ${fmt(liveAvailable)}.`,
                        liveBalance: liveAvailable,
                        requestedAmount: amount > 0 ? amount : null,
                        primaryLabel: "Isi Rp 25.000",
                        onPrimary: () => {
                            amtEl.value = String(MIN_PAYOUT_AMOUNT);
                            amtEl.focus();
                        },
                        secondaryLabel: "Tutup"
                    });
                    return;
                }

                if (amount > liveAvailable) {
                    resetSubmitBtn();
                    showPayoutNoticeModal({
                        title: "Nominal Melebihi Saldo",
                        message: `Nominal yang Anda masukkan melebihi saldo siap cair. Saldo saat ini ${fmt(liveAvailable)}.`,
                        liveBalance: liveAvailable,
                        requestedAmount: amount,
                        primaryLabel: `Tarik Semua (${fmt(liveAvailable)})`,
                        onPrimary: () => {
                            amtEl.value = String(Math.floor(liveAvailable));
                            amtEl.focus();
                        },
                        secondaryLabel: "Tutup"
                    });
                    return;
                }

                // Tampilkan pop-up konfirmasi rekening & nominal sebelum mengirim
                resetSubmitBtn();
                showPayoutNoticeModal({
                    title: "Konfirmasi Penarikan Dana",
                    message: "Periksa kembali nominal dan rekening tujuan Anda sebelum permintaan dikirim ke admin.",
                    variant: "confirm",
                    customRows: [
                        { label: "Nominal Penarikan", value: fmt(amount), tone: "highlight" },
                        { label: "Bank / E-Wallet", value: latestVer.bankName },
                        { label: "Nomor Rekening", value: latestVer.bankAccount },
                        { label: "Atas Nama", value: latestVer.bankHolder },
                        { label: "Sisa Saldo Setelah Tarik", value: fmt(Math.max(0, liveAvailable - amount)) }
                    ],
                    primaryLabel: "Ya, Kirim Penarikan",
                    secondaryLabel: "Batal",
                    onPrimary: async () => {
                        submitBtn.disabled = true;
                        submitBtn.textContent = "Mengirim...";
                        const { error } = await window.sb.rpc("request_seller_payout", { p_amount: amount });
                        if (error) {
                            errEl.textContent = error.message;
                            resetSubmitBtn();
                            return;
                        }
                        payoutHistoryTab = "payouts";
                        window.EbookHubAuth?.showToast("Permintaan penarikan dana berhasil dikirim ke admin!", "success");
                        loadSellerPayoutSection(user, window.EbookHubAuth?.getSellerVerification?.() || latestVer);
                    }
                });
            });
        } catch (err) {
            if (seq !== payoutLoadSeq) return;
            body.innerHTML = `<div style="display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;">
                <p style="font-size:0.85rem;color:var(--muted);margin:0;">Gagal memuat saldo: ${esc(err.message)}</p>
                <button type="button" class="btn btn-secondary btn-sm" id="retryPayoutLoadBtn">Coba Lagi</button>
            </div>`;
            body.querySelector("#retryPayoutLoadBtn")?.addEventListener("click", () => {
                body.innerHTML = `<p style="font-size:0.86rem;color:var(--muted);">Memuat ringkasan saldo penjual...</p>`;
                loadSellerPayoutSection(user, latestVer);
            });
        }
    }

    window.openSellModal = openSellModal;
    window.openEditProductModal = openEditProductModal;

    /* ----------------------------------------------------------------------
       Initialization & Form Bindings
    ---------------------------------------------------------------------- */
    document.addEventListener("DOMContentLoaded", () => {
        const navbar = document.getElementById("navbar");
        window.addEventListener("scroll", () => {
            navbar?.classList.toggle("scrolled", window.scrollY > 8);
        });

        // Mobile Drawer
        const mobileDrawer = document.getElementById("mobileDrawer");
        document.getElementById("openMobileMenu")?.addEventListener("click", () => mobileDrawer?.classList.add("open"));
        document.getElementById("closeMobileMenu")?.addEventListener("click", () => mobileDrawer?.classList.remove("open"));
        document.getElementById("closeMobileBackdrop")?.addEventListener("click", () => mobileDrawer?.classList.remove("open"));

        // Sell Modal Close
        const sellModal = document.getElementById("sellModal");
        document.getElementById("closeSellModal")?.addEventListener("click", () => sellModal?.classList.remove("open"));
        sellModal?.addEventListener("click", e => {
            if (e.target === sellModal) sellModal.classList.remove("open");
        });

        // Edit Store Modal Close
        const editStoreModal = document.getElementById("editStoreModal");
        document.getElementById("closeEditStoreModal")?.addEventListener("click", () => editStoreModal?.classList.remove("open"));
        document.getElementById("cancelEditStoreBtn")?.addEventListener("click", () => editStoreModal?.classList.remove("open"));
        editStoreModal?.addEventListener("click", e => {
            if (e.target === editStoreModal) editStoreModal.classList.remove("open");
        });

        // Preview Modal Close
        const previewModal = document.getElementById("sellerPreviewModal");
        document.getElementById("closeSellerPreviewModal")?.addEventListener("click", () => previewModal?.classList.remove("open"));
        previewModal?.addEventListener("click", e => {
            if (e.target === previewModal) previewModal.classList.remove("open");
        });

        // Payout Notice Modal Close
        const payoutNoticeModal = document.getElementById("payoutNoticeModal");
        document.getElementById("closePayoutNoticeModal")?.addEventListener("click", () => payoutNoticeModal?.classList.remove("open"));
        payoutNoticeModal?.addEventListener("click", e => {
            if (e.target === payoutNoticeModal) payoutNoticeModal.classList.remove("open");
        });

        // Multi-Photo Input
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

        // Submit Sell / Edit Product Form
        document.getElementById("sellProductForm")?.addEventListener("submit", async e => {
            e.preventDefault();
            const user = window.EbookHubAuth?.getCurrentUser();
            if (!user || !window.EbookHubAuth?.isVerifiedSeller()) {
                sellModal?.classList.remove("open");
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

            const ver = window.EbookHubAuth.getSellerVerification();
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

                    window.EbookHubAuth.showToast("Produk berhasil ditambahkan ke toko Anda.", "success");
                }

                e.target.reset();
                sellPhotoList = [];
                renderSellPhotosGrid();
                sellModal?.classList.remove("open");
                renderSellerProfile();
            } catch (err) {
                errEl.textContent = "Gagal menyimpan produk: " + err.message;
            } finally {
                submitBtn.disabled = false;
                submitBtn.textContent = prevBtnText;
            }
        });

        // Edit Store Modal Avatar Picker Bindings
        const avatarFileInput = document.getElementById("esAvatarFile");
        document.getElementById("esUploadAvatarBtn")?.addEventListener("click", () => {
            avatarFileInput?.click();
        });
        document.getElementById("esResetAvatarBtn")?.addEventListener("click", () => {
            if (editAvatarState.previewUrl && editAvatarState.previewUrl.startsWith("blob:")) {
                URL.revokeObjectURL(editAvatarState.previewUrl);
            }
            editAvatarState = { value: "", file: null, previewUrl: "" };
            if (avatarFileInput) avatarFileInput.value = "";
            renderEditAvatarPicker();
        });
        document.getElementById("esStoreName")?.addEventListener("input", () => {
            if (!editAvatarState.value && !editAvatarState.file) {
                renderEditAvatarPicker();
            }
        });
        avatarFileInput?.addEventListener("change", () => {
            const file = avatarFileInput.files?.[0];
            const errEl = document.getElementById("editStoreFormError");
            if (!file) return;
            if (errEl) errEl.textContent = "";
            if (!/^image\/(jpeg|png|webp)$/i.test(file.type)) {
                if (errEl) errEl.textContent = "Format foto profil harus JPG, PNG, atau WebP.";
                avatarFileInput.value = "";
                return;
            }
            if (file.size > 5 * 1024 * 1024) {
                if (errEl) errEl.textContent = "Ukuran foto profil maksimal 5 MB.";
                avatarFileInput.value = "";
                return;
            }
            if (editAvatarState.previewUrl && editAvatarState.previewUrl.startsWith("blob:")) {
                URL.revokeObjectURL(editAvatarState.previewUrl);
            }
            editAvatarState = {
                value: "",
                file,
                previewUrl: URL.createObjectURL(file)
            };
            renderEditAvatarPicker();
        });

        // Submit Edit Store Profile Form
        document.getElementById("editStoreForm")?.addEventListener("submit", async e => {
            e.preventDefault();
            const user = window.EbookHubAuth?.getCurrentUser();
            if (!user || !window.sb) return;

            const storeName = document.getElementById("esStoreName").value.trim();
            const category = document.getElementById("esCategory").value;
            const whatsapp = document.getElementById("esWhatsapp").value.trim();
            const portfolio = document.getElementById("esPortfolio").value.trim();
            const bankName = (document.getElementById("esBankName")?.value || "").trim();
            const bankAccountRaw = (document.getElementById("esBankAccount")?.value || "").trim();
            const bankAccount = bankAccountRaw.replace(/\D/g, "");
            const bankHolder = (document.getElementById("esBankHolder")?.value || "").trim();
            const errEl = document.getElementById("editStoreFormError");
            const saveBtn = document.getElementById("saveEditStoreBtn");
            errEl.textContent = "";

            if (storeName.length < 3) {
                errEl.textContent = "Nama toko minimal 3 karakter.";
                return;
            }
            if (!/^(\+62|62|0)8[1-9][0-9]{7,11}$/.test(whatsapp.replace(/[\s-]/g, ""))) {
                errEl.textContent = "Masukkan nomor WhatsApp Indonesia yang valid.";
                return;
            }
            if (portfolio && !/^https?:\/\/.+/i.test(portfolio)) {
                errEl.textContent = "Link portofolio harus diawali https:// atau http://.";
                return;
            }

            const hasAnyBankInput = Boolean(bankName || bankAccountRaw || bankHolder);
            if (hasAnyBankInput) {
                if (!bankName) {
                    errEl.textContent = "Pilih Bank atau E-Wallet untuk rekening pencairan.";
                    return;
                }
                if (bankAccount.length < 8) {
                    errEl.textContent = "Nomor rekening / e-wallet minimal 8 digit angka.";
                    return;
                }
                if (bankHolder.length < 2) {
                    errEl.textContent = "Masukkan nama pemilik rekening yang valid.";
                    return;
                }
            }

            saveBtn.disabled = true;
            saveBtn.textContent = editAvatarState.file ? "Mengunggah foto..." : "Menyimpan...";

            let finalAvatarUrl = editAvatarState.value || null;
            if (editAvatarState.file) {
                try {
                    if (typeof window.uploadSellerAvatarToSupabase !== "function") {
                        throw new Error("Fitur unggah foto belum siap.");
                    }
                    finalAvatarUrl = await window.uploadSellerAvatarToSupabase(editAvatarState.file, user.id);
                } catch (uploadErr) {
                    saveBtn.disabled = false;
                    saveBtn.textContent = "Simpan Profil";
                    errEl.textContent = uploadErr.message || "Gagal mengunggah foto profil.";
                    return;
                }
            }

            saveBtn.textContent = "Menyimpan...";

            const updatePayload = {
                store_name: storeName,
                store_category: category,
                whatsapp,
                portfolio: portfolio || null,
                avatar_url: finalAvatarUrl
            };
            if (hasAnyBankInput) {
                updatePayload.bank_name = bankName;
                updatePayload.bank_account = bankAccount;
                updatePayload.bank_holder = bankHolder;
            }

            let { error } = await window.sb
                .from("profiles")
                .update(updatePayload)
                .eq("id", user.id);

            // Fallback halus jika kolom avatar_url belum dijalankan di Supabase
            if (error && /avatar_url/i.test(String(error.message || ""))) {
                delete updatePayload.avatar_url;
                const retry = await window.sb
                    .from("profiles")
                    .update(updatePayload)
                    .eq("id", user.id);
                error = retry.error;
                if (!error) {
                    window.EbookHubAuth?.showToast("Profil disimpan, jalankan patch-avatar-penjual.txt di Supabase agar foto profil aktif.", "info");
                }
            }

            saveBtn.disabled = false;
            saveBtn.textContent = "Simpan Profil";

            if (error) {
                errEl.textContent = "Gagal memperbarui profil toko: " + error.message;
                return;
            }

            if (editAvatarState.previewUrl && editAvatarState.previewUrl.startsWith("blob:")) {
                URL.revokeObjectURL(editAvatarState.previewUrl);
            }
            editAvatarState = { value: finalAvatarUrl || "", file: null, previewUrl: "" };

            await window.EbookHubAuth.refreshProfile();
            editStoreModal?.classList.remove("open");
            window.EbookHubAuth.showToast("Profil toko berhasil diperbarui.", "success");
            renderSellerProfile();
        });

        window.addEventListener("ebookhub:authchange", renderSellerProfile);
        window.addEventListener("ebookhub:productschange", renderSellerProfile);
        renderSellerProfile();
    });
})();
