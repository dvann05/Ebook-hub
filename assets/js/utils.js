/* ===========================================================
   EbookHub - utils.js
   =========================================================== */

/* ===========================
   FORMAT DOWNLOAD
=========================== */
function asset(path) {

    if (!path) return "";

    return location.pathname.startsWith("/ebook/")
        ? "../" + path
        : path;

}

function pageUrl(slug) {

    return location.pathname.startsWith("/ebook/")
        ? `${slug}.html`
        : `ebook/${slug}.html`;

}


function formatDownloads(downloads) {
    const val = Number(downloads || 0);
    if (val >= 1000000) {
        return (val / 1000000).toFixed(1) + " Juta";
    }
    if (val >= 1000) {
        return (val / 1000).toFixed(1) + " Ribu";
    }
    return val.toString();
}

/* ===========================
   FORMAT RATING
=========================== */

function formatRating(rating) {

    return Number(rating).toFixed(1);

}

/* ===========================
   CREATE EBOOK CARD
=========================== */

function createEbookCard(book) {

    return `

    <article class="ebook-card fade-in">

        <div class="ebook-cover">

            <img
                src="${asset(book.image)}"
                alt="${book.title}"
                loading="lazy"
            >

            <span class="category-badge">

                ${book.category}

            </span>

        </div>

        <div class="ebook-body">

            <h3>${book.title}</h3>

            <p>${book.description || "Temukan ebook berkualitas untuk meningkatkan pengetahuan dan keterampilan Anda."}</p>

            <div class="ebook-info">

                <span>${formatRating(book.rating || 5)}</span>

                <span>${formatDownloads(book.sales || book.downloads || 0)} terjual</span>

            </div>

            <a
    href="${pageUrl(book.slug)}"
    class="ebook-btn"
>
    Lihat Detail
</a>

        </div>

    </article>

    `;

}

/* ===========================
   GET EBOOK BY ID
=========================== */

function getEbookById(id) {

    return ebooks.find(ebook => String(ebook.id) === String(id));

}

/* ===========================
   GET EBOOKS BY CATEGORY
=========================== */

function getEbooksByCategory(category) {

    if (!category || category === "Semua") {

        return ebooks;

    }

    return ebooks.filter(ebook => ebook.category === category);

}

/* ===========================
   SEARCH EBOOK
=========================== */

function searchEbooks(keyword) {

    if (!keyword) {

        return ebooks;

    }

    const search = keyword.toLowerCase();

    return ebooks.filter(ebook =>

        ebook.title.toLowerCase().includes(search) ||

        ebook.category.toLowerCase().includes(search) ||

        (ebook.description || "").toLowerCase().includes(search)

    );

}
