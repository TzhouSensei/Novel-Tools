(function () {
    "use strict";

    const capacitorLibraryPicker = async () => {
        const native =
            typeof Capacitor !== "undefined" &&
            (typeof Capacitor.isNativePlatform !== "function" ||
                Capacitor.isNativePlatform());
        const picker = native && Capacitor.Plugins?.FilePicker;
        if (!picker?.pickFiles) return null;
        const result = await picker.pickFiles({
            types: ["text/plain", "text/*"],
            multiple: true,
            readData: true,
        });
        return (result?.files || []).map((picked) => {
            const raw = atob(
                String(picked.data || "").replace(/^data:[^;]+;base64,/, ""),
            );
            return new File(
                [Uint8Array.from(raw, (char) => char.charCodeAt(0))],
                picked.name,
                {
                    type: picked.mimeType || "text/plain",
                },
            );
        });
    };
    let searchQuery = "";
    let sortMode = "recent";
    let renderVersion = 0;

    function tFn(key, fallback) {
        return typeof t === "function" ? t(key, fallback) : fallback;
    }

    function toast(msg) {
        const el = document.getElementById("toast");
        if (!el) return;
        el.textContent = msg;
        el.classList.add("show");
        clearTimeout(toast._timer);
        toast._timer = setTimeout(() => el.classList.remove("show"), 2500);
    }

    async function renderStories() {
        const list = document.getElementById("stories-list");
        const currentRender = ++renderVersion;
        list.innerHTML = "";

        let books = await mdtGetAllBooks();
        if (currentRender !== renderVersion) return;

        if (searchQuery) {
            const q = searchQuery.toLowerCase();
            books = books.filter(
                (b) =>
                    (b.title || "").toLowerCase().includes(q) ||
                    (b.description || "").toLowerCase().includes(q),
            );
        }

        books.sort((a, b) => {
            switch (sortMode) {
                case "title":
                    return (a.title || "").localeCompare(b.title || "");
                case "created":
                    return (b.createdAt || 0) - (a.createdAt || 0);
                case "recent":
                default:
                    return (b.lastReadAt || 0) - (a.lastReadAt || 0);
            }
        });

        if (books.length === 0) {
            list.innerHTML = `
                <div class="empty-state">
                    <div class="big-icon">📖</div>
                    <p>${tFn("mdt.library.empty", "Thư viện trống. Hãy import file TXT hoặc tạo truyện mới!")}</p>
                    <button class="btn btn-primary" onclick="document.getElementById('library-add-button').click()">
                        ${tFn("mdt.library.import", "➕ Import truyện")}
                    </button>
                </div>
            `;
            return;
        }

        books.forEach((book) => {
            const card = document.createElement("div");
            card.className = "story-card";

            const coverHtml = `
                <img class="story-cover" src="data:image/svg+xml;utf8,${encodeURIComponent(
                    `<svg xmlns='http://www.w3.org/2000/svg' width='56' height='78' viewBox='0 0 56 78'><rect width='56' height='78' fill='%23ccc'/><text x='50%' y='50%' dominant-baseline='middle' text-anchor='middle' font-family='sans-serif' font-size='10' fill='%23666'>${tFn("library.no_cover", "No Cover")}</text></svg>`,
                )}" alt="Cover" />`;

            const readLabel = tFn("mdt.library.read", "Đọc");
            const editLabel = tFn("mdt.library.edit", "Sửa");
            const isLinked = !!(book.sourcePath || book.fileHandle);
            const linkedLabel = isLinked
                ? `<div class="story-meta">${escapeHtml(book.sourceFileName || "")} · Đã liên kết file gốc</div>`
                : "";

            card.innerHTML = `
                ${coverHtml}
                <div class="story-info">
                    <div class="story-title">${escapeHtml(book.title || "")}</div>
                    <div class="story-meta">
                        ${tFn("mdt.library.chapters", "Chương")}: ${book.chapterCount || 0}
                        ${book.lastReadChapterIndex ? ` · ${tFn("mdt.library.last_read", "Đọc tới")} #${book.lastReadChapterIndex + 1}` : ""}
                    </div>
                    ${linkedLabel}
                </div>
                <div class="story-actions">
                    <button class="btn-read">📖 ${readLabel}</button>
                    <button class="btn-edit">✏️ ${editLabel}</button>
                    <button class="btn-delete-story" title="Xóa">🗑</button>
                </div>
            `;

            card.querySelector(".btn-read").addEventListener("click", (e) => {
                e.stopPropagation();
                openReader(book);
            });

            card.querySelector(".btn-edit").addEventListener("click", (e) => {
                e.stopPropagation();
                openEditor(book);
            });

            card.querySelector(".btn-delete-story").addEventListener(
                "click",
                async (e) => {
                    e.stopPropagation();
                    if (
                        !confirm(
                            tFn("library.confirm_delete", "Xóa truyện này?"),
                        )
                    )
                        return;
                    await mdtDeleteBook(book.id);
                    toast(tFn("mdt.library.deleted", "Đã xóa truyện!"));
                    renderStories();
                },
            );

            list.appendChild(card);
        });
    }

    async function openReader(book) {
        try {
            await localFileAccess.requestReadPermission(book);
            localStorage.setItem("mdt_active_book_id", book.id);
            window.location.href = "reader.html";
        } catch (error) {
            console.error("Could not open the linked MDT file:", error);
            toast(
                tFn("mdt.library.import_error", "Không thể mở file đã liên kết: ") +
                    error.message,
            );
        }
    }

    async function openEditor(book) {
        try {
            await localFileAccess.requestReadPermission(book);
            localStorage.setItem("mdt_active_book_id", book.id);
            window.location.href = "editor.html";
        } catch (error) {
            console.error("Could not edit the linked MDT file:", error);
            toast(
                tFn("mdt.library.import_error", "Không thể mở file đã liên kết: ") +
                    error.message,
            );
        }
    }

    function escapeHtml(str) {
        const A = () => String.fromCharCode(38);
        return String(str)
            .replace(/&/g, () => A() + "amp;")
            .replace(/</g, () => A() + "lt;")
            .replace(/>/g, () => A() + "gt;")
            .replace(/"/g, () => A() + "quot;");
    }

    async function handleImportFiles(files) {
        const fileArray = Array.from(files).filter((f) =>
            /\.txt$/i.test(f.name),
        );
        if (fileArray.length === 0) return;

        for (const file of fileArray) {
            toast(tFn("mdt.library.importing", "Đang nhập: ") + file.name);
            try {
                const text = await file.text();
                const parsed = parseMDTText(
                    text,
                    file.name.replace(/\.txt$/i, ""),
                );
                await mdtCreateBook(parsed, file.name);
                toast(tFn("mdt.library.imported", "Đã nhập: ") + parsed.title);
            } catch (err) {
                console.error(err);
                toast(
                    tFn("mdt.library.import_error", "Lỗi khi nhập: ") +
                        file.name,
                );
            }
        }

        document.getElementById("library-file-input").value = "";
        renderStories();
    }

    async function handleLoadLinkedFile() {
        document.getElementById("library-import-overlay").classList.remove("show");
        try {
            const reference = await localFileAccess.pick({
                extension: "txt",
                mimeType: "text/plain",
                description: "Text files",
            });
            if (!reference) return;
            await localFileAccess.requestReadPermission(reference);
            const text = await reference.file.text();
            const parsed = parseMDTText(
                text,
                reference.file.name.replace(/\.txt$/i, ""),
            );
            await mdtCreateBook(parsed, reference.file.name, reference);
            toast(`Đã liên kết: ${parsed.title}`);
            renderStories();
        } catch (error) {
            if (error.name !== "AbortError") {
                console.error("Could not link the MDT file:", error);
                toast(
                    tFn("mdt.library.import_error", "Lỗi khi nhập: ") +
                        error.message,
                );
            }
        }
    }

    function showCreateModal() {
        document.getElementById("create-modal").classList.add("show");
        document.getElementById("create-title").value = "";
        document.getElementById("create-desc").value = "";
        document.getElementById("create-chars").value = "";
        document.getElementById("create-title").focus();
    }

    function hideCreateModal() {
        document.getElementById("create-modal").classList.remove("show");
    }

    async function handleCreateStory() {
        const title = document.getElementById("create-title").value.trim();
        if (!title) {
            toast(
                tFn("mdt.library.create.need_title", "Vui lòng nhập tiêu đề!"),
            );
            return;
        }

        const desc = document.getElementById("create-desc").value.trim();
        const chars = document
            .getElementById("create-chars")
            .value.split("\n")
            .map((c) => c.trim())
            .filter(Boolean);

        const book = await mdtCreateBook(
            {
                title: title,
                description: desc || "Chưa cập nhật",
                characters: chars,
                chapters: [
                    {
                        title: "1.Chương mở đầu",
                        body: "•\nNội dung chương ở đây\n•",
                    },
                ],
            },
            "",
        );

        hideCreateModal();
        renderStories();
        openEditor(book.id);
    }

    document.addEventListener("DOMContentLoaded", () => {
        const libraryFileInput = document.getElementById("library-file-input");
        document
            .getElementById("library-add-button")
            .addEventListener("click", () => {
                document.getElementById("library-import-overlay").classList.add("show");
            });
        document
            .querySelector("#library-import-overlay [data-library-mode='import']")
            .addEventListener("click", () => {
                document.getElementById("library-import-overlay").classList.remove("show");
                libraryFileInput.click();
            });
        document
            .querySelector("#library-import-overlay [data-library-mode='link']")
            .addEventListener("click", handleLoadLinkedFile);
        document
            .querySelector("#library-import-overlay .library-import-cancel")
            .addEventListener("click", () => {
                document.getElementById("library-import-overlay").classList.remove("show");
            });
        libraryFileInput.addEventListener("click", async (e) => {
                if (!nativeBridge.canPick()) return;
                e.preventDefault();
            const files = await capacitorLibraryPicker();
            if (!files) return;
            const transfer = new DataTransfer();
            files.forEach((file) => transfer.items.add(file));
            libraryFileInput.files = transfer.files;
            libraryFileInput.dispatchEvent(
                new Event("change", { bubbles: true }),
            );
        });
        libraryFileInput.addEventListener("change", (e) => {
            handleImportFiles(e.target.files);
        });

        document
            .getElementById("new-chapter-btn")
            .addEventListener("click", showCreateModal);
        document
            .getElementById("create-cancel")
            .addEventListener("click", hideCreateModal);
        document
            .getElementById("create-ok")
            .addEventListener("click", handleCreateStory);

        document
            .getElementById("search-input")
            .addEventListener("input", (e) => {
                searchQuery = e.target.value.toLowerCase();
                renderStories();
            });

        document
            .getElementById("sort-select")
            .addEventListener("change", (e) => {
                sortMode = e.target.value;
                renderStories();
            });

        renderStories();
    });

    if (typeof onI18nChange === "function") {
        onI18nChange(() => {
            applyLibraryI18n();
            renderStories();
        });
    }

    function applyLibraryI18n() {
        document.querySelectorAll("[data-i18n]").forEach((el) => {
            const key = el.getAttribute("data-i18n");
            if (!key) return;
            el.textContent = t(key);
        });
        document.querySelectorAll("[data-i18n-placeholder]").forEach((el) => {
            const key = el.getAttribute("data-i18n-placeholder");
            if (!key) return;
            el.placeholder = t(key);
        });
    }
})();
