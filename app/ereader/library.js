const DB_NAME = "EpubReaderLocalDB";
const DB_VERSION = 2;
const STORE_NAME = "bookshelf";
const ASSET_STORE_NAME = "assets";
const SHORTCUTS_KEY = "ereader_book_shortcuts";
let searchQuery = "";
let sortMode = "name";
let activeContextBookId = null;
let activeContextBook = null;
let longTouchTimer = null;

function applyTranslations() {
    document.querySelectorAll("[data-i18n]").forEach((el) => {
        const key = el.getAttribute("data-i18n");
        if (typeof t === "function") {
            el.innerText = t(key);
        }
    });
}
function openDB() {
    return new Promise((resolve, reject) => {
        const request = indexedDB.open(DB_NAME, DB_VERSION);
        request.onerror = () => reject(request.error);
        request.onsuccess = () => resolve(request.result);
        request.onupgradeneeded = (e) => {
            const db = e.target.result;
            if (!db.objectStoreNames.contains(STORE_NAME)) {
                db.createObjectStore(STORE_NAME, { keyPath: "id" });
            }
            if (!db.objectStoreNames.contains(ASSET_STORE_NAME)) {
                db.createObjectStore(ASSET_STORE_NAME, {
                    keyPath: "path",
                });
            }
        };
    });
}
function getShortcuts() {
    return JSON.parse(localStorage.getItem(SHORTCUTS_KEY) || "[]");
}
function saveShortcuts(shortcuts) {
    localStorage.setItem(SHORTCUTS_KEY, JSON.stringify(shortcuts));
}
function getShortcut(bookId) {
    return getShortcuts().find((book) => book.id === bookId);
}
function saveShortcutToStorage(book) {
    const shortcuts = getShortcuts();
    const existingIndex = shortcuts.findIndex((item) => item.id === book.id);
    if (existingIndex === -1) shortcuts.push(book);
    else shortcuts[existingIndex] = book;
    saveShortcuts(shortcuts);
}
async function blobToDataUrl(blob) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ""));
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(blob);
    });
}
async function renderRecentBooks() {
    const grid = document.getElementById("recent-grid");

    let books = [...(await getAllBooksFromStorage()), ...getShortcuts()];

    books = books
        .filter((b) => b.lastReadAt)
        .sort((a, b) => b.lastReadAt - a.lastReadAt)
        .slice(0, 10);

    grid.innerHTML = "";

    if (books.length === 0) {
        grid.innerHTML = "<p>Chưa có sách nào được đọc.</p>";
        return;
    }

    books.forEach((book) => {
        const card = document.createElement("div");
        card.className = "book-card";
        let coverSrc = `data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='100' height='140' viewBox='0 0 100 140'><rect width='100' height='140' fill='%23ccc'/><text x='50%' y='50%' dominant-baseline='middle' text-anchor='middle' font-family='sans-serif' font-size='12' fill='%23666'>${t("library.no_cover")}</text></svg>`;
        if (book.coverBlob) {
            coverSrc = URL.createObjectURL(book.coverBlob);
        } else if (book.coverDataUrl) {
            coverSrc = book.coverDataUrl;
        }
        card.innerHTML = `                        <button class="btn-delete" onclick="event.stopPropagation(); removeRecentBook('${book.id}')">✕</button>                        <img class="book-cover" src="${coverSrc}" alt="Cover">                        <div class="book-title">${book.title}</div>                        <div class="book-author">${book.author}</div>                    `;
        card.onclick = () => openBookInReader(book.id, book);

        attachContextMenuEvents(card, book);

        grid.appendChild(card);
    });
}
async function saveBookToStorage(bookData) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
        const transaction = db.transaction(STORE_NAME, "readwrite");
        const store = transaction.objectStore(STORE_NAME);
        const request = store.put(bookData);
        request.onsuccess = () => resolve();
        request.onerror = () => reject(request.error);
    });
}
async function updateLastRead(bookId) {
    const shortcut = getShortcut(bookId);
    if (shortcut) {
        shortcut.lastReadAt = Date.now();
        saveShortcutToStorage(shortcut);
        return;
    }

    const db = await openDB();

    return new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, "readwrite");
        const store = tx.objectStore(STORE_NAME);

        const req = store.get(bookId);

        req.onsuccess = () => {
            const book = req.result;

            if (!book) {
                resolve();
                return;
            }

            book.lastReadAt = Date.now();

            store.put(book);
        };

        req.onerror = () => {
            reject(req.error);
        };
        tx.oncomplete = () => {
            resolve();
        };

        tx.onerror = () => {
            reject(tx.error);
        };

        tx.onabort = () => {
            reject(tx.error || new Error("IndexedDB transaction aborted"));
        };
    });
}
async function removeFromRecent(bookId) {
    const shortcut = getShortcut(bookId);
    if (shortcut) {
        delete shortcut.lastReadAt;
        saveShortcutToStorage(shortcut);
        return;
    }

    const db = await openDB();

    return new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, "readwrite");
        const store = tx.objectStore(STORE_NAME);

        const req = store.get(bookId);

        req.onsuccess = () => {
            const book = req.result;

            if (!book) {
                resolve();
                return;
            }

            delete book.lastReadAt;

            store.put(book);

            resolve();
        };

        req.onerror = () => reject(req.error);
    });
}
async function saveAssetToStorage(assetData) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
        const transaction = db.transaction(ASSET_STORE_NAME, "readwrite");
        const store = transaction.objectStore(ASSET_STORE_NAME);
        const request = store.put(assetData);
        request.onsuccess = () => resolve();
        request.onerror = () => reject(request.error);
    });
}
function normalizeAssetPath(path) {
    return (path || "")
        .replace(/\\/g, "/")
        .replace(/^\/+/, "")
        .replace(/\/+/g, "/");
}
function isImagePath(path) {
    return /\.(jpe?g|png|gif|svg|webp|bmp|avif|ico)$/i.test(path);
}
async function saveAssetsToStorage(zip, opfPath) {
    const basePath = opfPath.includes("/")
        ? opfPath.substring(0, opfPath.lastIndexOf("/")) + "/"
        : "";

    const entries = Object.keys(zip.files).filter(
        (filePath) => !zip.files[filePath].dir && isImagePath(filePath),
    );

    for (const entryPath of entries) {
        const file = zip.file(entryPath);
        if (!file) continue;
        const blob = await file.async("blob");
        const normalizedPath = normalizeAssetPath(entryPath);
        await saveAssetToStorage({
            path: normalizedPath,
            fileName: normalizedPath.split("/").pop(),
            fullPath: normalizedPath,
            mimeType: blob.type || "image/octet-stream",
            blob,
        });
    }
}
async function getAllBooksFromStorage() {
    const db = await openDB();
    return new Promise((resolve, reject) => {
        const transaction = db.transaction(STORE_NAME, "readonly");
        const store = transaction.objectStore(STORE_NAME);
        const request = store.getAll();
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
    });
}
async function deleteBookFromStorage(id) {
    const shortcuts = getShortcuts();
    const remainingShortcuts = shortcuts.filter((book) => book.id !== id);
    if (remainingShortcuts.length !== shortcuts.length) {
        saveShortcuts(remainingShortcuts);
        return;
    }

    const db = await openDB();
    return new Promise((resolve, reject) => {
        const transaction = db.transaction(STORE_NAME, "readwrite");
        const store = transaction.objectStore(STORE_NAME);
        const request = store.delete(id);
        request.onsuccess = () => resolve();
        request.onerror = () => reject(request.error);
    });
}
document
    .getElementById("library-file-input")
    .addEventListener("change", handleImportEpub);
document
    .getElementById("library-add-button")
    .addEventListener("click", () => {
        document.getElementById("library-import-overlay").classList.add("show");
    });
document
    .querySelector("#library-import-overlay [data-library-mode='import']")
    .addEventListener("click", () => {
        document.getElementById("library-import-overlay").classList.remove("show");
        document.getElementById("library-file-input").click();
    });
document
    .querySelector("#library-import-overlay [data-library-mode='open']")
    .addEventListener("click", openEpubFromComputer);
document
    .querySelector("#library-import-overlay .library-import-cancel")
    .addEventListener("click", () => {
        document.getElementById("library-import-overlay").classList.remove("show");
    });

async function openEpubFromComputer() {
    document.getElementById("library-import-overlay").classList.remove("show");
    try {
        const reference = await localFileAccess.pick({
            extension: "epub",
            mimeType: "application/epub+zip",
            description: "EPUB books",
        });
        if (reference) {
            await importEpubFiles([reference.file], reference);
        }
    } catch (error) {
        if (error.name !== "AbortError") {
            console.error("Could not open the EPUB file:", error);
            alert(`Không thể mở file EPUB: ${error.message}`);
        }
    }
}

async function handleImportEpub(e) {
    await importEpubFiles(e.target.files);
    e.target.value = "";
}

async function importEpubFiles(files, linkedReference = null) {
    if (!files || files.length === 0) return;

    const fileArray = Array.from(files);

    const importPromises = fileArray.map(async (file) => {
        if (!/\.epub$/i.test(file.name)) return;

        try {
            const arrayBuffer = await file.arrayBuffer();
            const zip = await JSZip.loadAsync(arrayBuffer);

            const containerXmlStr = await zip
                .file("META-INF/container.xml")
                .async("string");
            const parser = new DOMParser();
            const containerDoc = parser.parseFromString(
                containerXmlStr,
                "text/xml",
            );
            const opfPath = containerDoc
                .querySelector("rootfile")
                .getAttribute("full-path");
            const opfStr = await zip.file(opfPath).async("string");
            const opfDoc = parser.parseFromString(opfStr, "text/xml");

            const metadata = opfDoc.querySelector("metadata");

            const title =
                metadata?.querySelector("dc\\:title")?.textContent ||
                metadata?.querySelector("title")?.textContent ||
                file.name.replace(".epub", "");

            const author =
                metadata?.querySelector("dc\\:creator")?.textContent ||
                metadata?.querySelector("creator")?.textContent ||
                t("library.unknown_author");

            const bookId =
                crypto.randomUUID?.() || title + Date.now() + Math.random();

            let coverHref = null;

            const coverMeta = opfDoc.querySelector('meta[name="cover"]');

            if (coverMeta) {
                const coverId = coverMeta.getAttribute("content");

                coverHref = opfDoc
                    .querySelector(`manifest > item[id="${coverId}"]`)
                    ?.[`getAttribute`]("href");
            }

            if (!coverHref) {
                coverHref = opfDoc
                    .querySelector('manifest > item[properties~="cover-image"]')
                    ?.getAttribute("href");
            }

            let coverBlob = null;
            if (coverHref) {
                let basePath = opfPath.includes("/")
                    ? opfPath.substring(0, opfPath.lastIndexOf("/")) + "/"
                    : "";
                let fullCoverPath = basePath + coverHref;
                const coverFile =
                    zip.file(fullCoverPath) || zip.file(coverHref);
                if (coverFile) coverBlob = await coverFile.async("blob");
            }

            if (!linkedReference) await saveAssetsToStorage(zip, opfPath);

            const existingShortcut = linkedReference
                ? [
                      ...getShortcuts(),
                      ...(linkedReference.fileHandle
                          ? await getAllBooksFromStorage()
                          : []),
                  ].find((book) =>
                      linkedReference.path
                          ? book.sourcePath === linkedReference.path
                          : linkedReference.fileHandle &&
                            book.fileHandle?.name === linkedReference.fileHandle.name,
                  )
                : null;

            const bookRecord = {
                id: existingShortcut?.id || bookId,
                title: title,
                author: author,
                fileBlob: linkedReference ? null : file,
                fileHandle: linkedReference?.fileHandle || existingShortcut?.fileHandle,
                coverBlob: coverBlob,
                coverDataUrl: linkedReference && coverBlob
                    ? await blobToDataUrl(coverBlob)
                    : "",
                sourcePath:
                    linkedReference?.path ||
                    file.sourcePath ||
                    existingShortcut?.sourcePath ||
                    "",
                sourceFileName: file.name,
                mimeType: file.type || "application/epub+zip",
                isShortcut: !!linkedReference,
                addedAt: Date.now(),
                size: file.size || 0,
                genre: extractGenre(opfDoc),
            };

            if (linkedReference) {
                if (existingShortcut?.lastReadAt) {
                    bookRecord.lastReadAt = existingShortcut.lastReadAt;
                }
                if (bookRecord.fileHandle) {
                    await saveBookToStorage(bookRecord);
                    if (existingShortcut) {
                        saveShortcuts(
                            getShortcuts().filter((book) => book.id !== existingShortcut.id),
                        );
                    }
                } else {
                    saveShortcutToStorage(bookRecord);
                }
            } else {
                await saveBookToStorage(bookRecord);
            }
            return bookRecord;
        } catch (err) {
            console.error(`Lỗi khi import file ${file.name}: `, err);
            if (linkedReference) {
                alert(`Không thể đọc EPUB đã chọn: ${err.message}`);
            }
            return null;
        }
    });

    const importedBooks = (await Promise.all(importPromises)).filter(Boolean);

    await renderRecentBooks();
    await renderLibraryGrid();
    return importedBooks;
}
window.addEventListener("message", async (event) => {
    if (
        event.source !== window.parent ||
        event.data?.action !== "import-epub-file" ||
        !(event.data.file instanceof File)
    ) {
        return;
    }

    const file = event.data.file;
    if (event.data.path) file.sourcePath = event.data.path;
    try {
        const existingBooks = [
            ...(await getAllBooksFromStorage()),
            ...getShortcuts(),
        ];
        const existingBook = file.sourcePath
            ? existingBooks.find((book) => book.sourcePath === file.sourcePath)
            : null;
        if (existingBook) {
            await openBookInReader(existingBook.id, existingBook);
            return;
        }

        const importedBooks = await importEpubFiles([file]);
        if (importedBooks.length) {
            await openBookInReader(importedBooks[0].id, importedBooks[0]);
        }
    } catch (error) {
        console.error("[EReader] Could not import external EPUB:", error);
        alert(`Không thể mở file EPUB: ${error.message}`);
    } finally {
        if (event.data.requestId && window.parent && window.parent !== window) {
            window.parent.postMessage(
                {
                    action: "external-file-complete",
                    requestId: event.data.requestId,
                },
                "*",
            );
        }
    }
});

function extractGenre(opfDoc) {
    const meta = opfDoc.querySelector("subject, dc\\:subject");
    return meta?.textContent?.trim() || "Unknown";
}
document.getElementById("search-input").addEventListener("input", (e) => {
    searchQuery = e.target.value.toLowerCase();
    renderLibraryGrid();
});

document.getElementById("sort-select").addEventListener("change", (e) => {
    sortMode = e.target.value;
    renderLibraryGrid();
});
function renderEmptyState() {
    const grid = document.getElementById("library-grid");
    grid.innerHTML = `                    <p style="grid-column: 1/-1; text-align:center; color:#999; padding: 40px 0;">                        ${t("library.empty_state")}                    </p>                `;
}
let renderToken = 0;
async function removeRecentBook(id) {
    await removeFromRecent(id);

    renderRecentBooks();
    renderLibraryGrid();
}
async function renderLibraryGrid() {
    const token = ++renderToken;
    const grid = document.getElementById("library-grid");
    grid.innerHTML = "";
    let books = [...(await getAllBooksFromStorage()), ...getShortcuts()];
    if (searchQuery) {
        books = books.filter((b) => {
            return (
                b.title?.toLowerCase().includes(searchQuery) ||
                b.author?.toLowerCase().includes(searchQuery) ||
                b.genre?.toLowerCase().includes(searchQuery)
            );
        });
    }
    if (token !== renderToken) return;
    if (books.length === 0) {
        renderEmptyState();
        return;
    }

    books.sort((a, b) => {
        switch (sortMode) {
            case "name":
                return (a.title || "").localeCompare(b.title || "");

            case "date":
                return (b.addedAt || 0) - (a.addedAt || 0);

            case "size":
                return (b.size || 0) - (a.size || 0);

            case "author":
                return (a.author || "").localeCompare(b.author || "");
            case "recent":
                return (b.lastReadAt || 0) - (a.lastReadAt || 0);
            case "genre":
                return (a.genre || "").localeCompare(b.genre || "");

            default:
                return 0;
        }
    });
    if (books.length === 0) {
        renderEmptyState();
        return;
    }
    books.forEach((book) => {
        const card = document.createElement("div");
        card.className = "book-card";
        let coverSrc = `data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='100' height='140' viewBox='0 0 100 140'><rect width='100' height='140' fill='%23ccc'/><text x='50%' y='50%' dominant-baseline='middle' text-anchor='middle' font-family='sans-serif' font-size='12' fill='%23666'>${t("library.no_cover")}</text></svg>`;
        if (book.coverBlob) {
            coverSrc = URL.createObjectURL(book.coverBlob);
        } else if (book.coverDataUrl) {
            coverSrc = book.coverDataUrl;
        }
        card.innerHTML = `                        <button class="btn-delete" onclick="event.stopPropagation(); askDeleteBook('${book.id}')">✕</button>                        <img class="book-cover" src="${coverSrc}" alt="Cover">                        <div class="book-title">${book.title}</div>                        <div class="book-author">${book.author}</div>                    `;
        card.onclick = () => openBookInReader(book.id, book);

        attachContextMenuEvents(card, book);

        grid.appendChild(card);
    });
}
async function askDeleteBook(id) {
    if (!confirm(t("library.confirm_delete"))) return;

    await deleteBookFromStorage(id);

    renderRecentBooks();
    renderLibraryGrid();
}
async function openBookInReader(bookId, book) {
    if (book?.fileHandle) {
        try {
            await localFileAccess.requestReadPermission(book);
        } catch (error) {
            alert(`Không thể mở sách đã liên kết: ${error.message}`);
            return;
        }
    }

    try {
        await updateLastRead(bookId);
    } catch (err) {
        console.error("[RECENT] save failed:", err);
    }

    localStorage.setItem("selected_local_book_id", bookId);
    window.location.href = "ereader.html";
}
onI18nChange(() => {
    applyI18n();
    renderRecentBooks();
    renderLibraryGrid();
});

document.addEventListener("contextmenu", (e) => {
    e.preventDefault();
});

function initCustomContextMenu() {
    if (document.getElementById("custom-context-menu")) return;

    const menu = document.createElement("div");
    menu.id = "custom-context-menu";

    Object.assign(menu.style, {
        position: "fixed",
        display: "none",
        zIndex: "99999",
        backgroundColor: "#ffffff",
        border: "1px solid #ddd",
        boxShadow: "0 2px 10px rgba(0,0,0,0.15)",
        borderRadius: "4px",
        padding: "4px 0",
        minWidth: "140px",
    });

    menu.innerHTML = `
        <button id="ctx-btn-edit" style="display:block; width:100%; padding:10px 15px; text-align:left; border:none; background:none; cursor:pointer; font-size:14px;">Edit Metadata</button>
        <button id="ctx-btn-remove" style="display:block; width:100%; padding:10px 15px; text-align:left; border:none; background:none; cursor:pointer; font-size:14px; color:red;">Remove Book</button>
    `;

    menu.querySelectorAll("button").forEach((btn) => {
        btn.addEventListener(
            "pointerenter",
            () => (btn.style.backgroundColor = "#f5f5f5"),
        );
        btn.addEventListener(
            "pointerleave",
            () => (btn.style.backgroundColor = "transparent"),
        );
    });

    document.body.appendChild(menu);

    document.getElementById("ctx-btn-remove").addEventListener("click", (e) => {
        e.stopPropagation();
        menu.style.display = "none";

        if (activeContextBookId) {
            askDeleteBook(activeContextBookId);
        }
    });

    document.getElementById("ctx-btn-edit").addEventListener("click", (e) => {
        e.stopPropagation();
        menu.style.display = "none";

        if (!activeContextBookId) return;

        localFileAccess
            .requestReadPermission(activeContextBook)
            .then(() => openMetadataEditor(activeContextBookId))
            .catch((error) => {
                alert(`Không thể mở sách đã liên kết: ${error.message}`);
            });
    });

    window.addEventListener("message", (e) => {
        if (e.data && e.data.action === "close_editor_iframe") {
            const modal = document.getElementById("epub-editor-modal");
            if (modal) modal.remove();

            if (typeof renderRecentBooks === "function") renderRecentBooks();
            if (typeof renderLibraryGrid === "function") renderLibraryGrid();
        }
    });

    document.addEventListener("click", () => {
        menu.style.display = "none";
    });
}

function openMetadataEditor(bookId) {
    const modal = document.createElement("div");
    modal.id = "epub-editor-modal";
    Object.assign(modal.style, {
        position: "fixed",
        top: "0",
        left: "0",
        width: "100vw",
        height: "100vh",
        backgroundColor: "rgba(0,0,0,0.5)",
        zIndex: "100000",
        display: "flex",
        justifyContent: "center",
        alignItems: "center",
    });

    const iframe = document.createElement("iframe");
    iframe.src = `../infoeditor/index.html?mode=iframe&bookId=${bookId}`;
    Object.assign(iframe.style, {
        width: "90vw",
        height: "90vh",
        border: "none",
        borderRadius: "8px",
        backgroundColor: "#ffffff",
    });

    modal.appendChild(iframe);
    document.body.appendChild(modal);
}

function showContextMenu(x, y, book) {
    const menu = document.getElementById("custom-context-menu");
    if (!menu) return;

    activeContextBook = book;
    activeContextBookId = book.id;

    menu.style.left = `${x}px`;
    menu.style.top = `${y}px`;
    menu.style.display = "block";

    const rect = menu.getBoundingClientRect();
    if (x + rect.width > window.innerWidth) {
        menu.style.left = `${window.innerWidth - rect.width - 5}px`;
    }
    if (y + rect.height > window.innerHeight) {
        menu.style.top = `${window.innerHeight - rect.height - 5}px`;
    }
}

function attachContextMenuEvents(cardElement, book) {
    cardElement.addEventListener("contextmenu", (e) => {
        e.preventDefault();
        e.stopPropagation();
        showContextMenu(e.clientX, e.clientY, book);
    });

    cardElement.addEventListener("pointerdown", (e) => {
        if (e.pointerType !== "touch") return;

        longTouchTimer = setTimeout(() => {
            showContextMenu(e.clientX, e.clientY, book);
            if (navigator.vibrate) navigator.vibrate(40);
        }, 700);
    });

    const cancelLongPress = () => {
        if (longTouchTimer) {
            clearTimeout(longTouchTimer);
            longTouchTimer = null;
        }
    };

    cardElement.addEventListener("pointerup", cancelLongPress);
    cardElement.addEventListener("pointermove", cancelLongPress);
    cardElement.addEventListener("pointercancel", cancelLongPress);
}

window.addEventListener("DOMContentLoaded", async () => {
    initCustomContextMenu();
    applyI18n();
    await Promise.all([renderRecentBooks(), renderLibraryGrid()]);
    if (window.parent && window.parent !== window) {
        window.parent.postMessage({ action: "ereader-ready" }, "*");
    }
});
