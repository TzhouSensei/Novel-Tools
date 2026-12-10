const saveCapacitorBlob = async (blob, name) =>
    nativeBridge.downloadFile(blob, name);
const pickCapacitorFile = async (input) =>
    nativeBridge.pickFile({
        types: input.accept
            ? input.accept.split(",")
            : ["application/epub+zip", "image/*"],
    });
document.addEventListener("click", async (event) => {
    const input = event.target;
    if (!(input instanceof HTMLInputElement) || input.type !== "file") return;
    if (!nativeBridge.canPick()) return;
    event.preventDefault();
    const file = await pickCapacitorFile(input);
    if (!file) return;
    const transfer = new DataTransfer();
    transfer.items.add(file);
    input.files = transfer.files;
    input.dispatchEvent(new Event("change", { bubbles: true }));
});
let epubFilesList = [];
let isIframeMode = false;
let iframeBookId = null;
const SHORTCUTS_KEY = "ereader_book_shortcuts";

const urlParams = new URLSearchParams(window.location.search);
if (urlParams.get("mode") === "iframe") {
    isIframeMode = true;
    iframeBookId = urlParams.get("bookId");

    document.getElementById("uploadCard").classList.add("hidden");
    document.getElementById("closeIframeBtn").classList.remove("hidden");

    document.getElementById("closeIframeBtn").onclick = () => {
        window.parent.postMessage({ action: "close_editor_iframe" }, "*");
    };
}

document
    .getElementById("importEpubFiles")
    .addEventListener("change", handleEpubSelect);
document.getElementById("clearAllBtn").addEventListener("click", clearAll);
document
    .getElementById("exportBulkBtn")
    .addEventListener("click", exportAllEpubs);

if (isIframeMode && iframeBookId) {
    loadEpubFromIndexedDB(iframeBookId);
}

async function loadEpubFromIndexedDB(bookId) {
    document.getElementById("progressCard").classList.remove("hidden");
    const progressBar = document.getElementById("progressBar");
    const statusText = document.getElementById("statusText");

    statusText.innerText = "Đang đọc dữ liệu sách...";

    try {
        const shortcut = JSON.parse(
            localStorage.getItem(SHORTCUTS_KEY) || "[]",
        ).find((book) => book.id === bookId);
        const db = shortcut ? null : await openLibraryDB();
        const bookData = shortcut || (await getBookRecord(db, bookId));
        if (
            !bookData ||
            (!bookData.fileBlob && !bookData.sourcePath && !bookData.fileHandle)
        ) {
            throw new Error("Không tìm thấy file sách trong thư viện");
        }

        const bookFile =
            bookData.fileBlob || (await localFileAccess.read(bookData));
        const zip = await JSZip.loadAsync(bookFile);
        const epubData = await parseEpubMetadata(
            zip,
            bookData.title + ".epub",
            "epub_single_mode",
        );

        epubData.dbRecord = bookData;
        epubFilesList.push(epubData);

        renderEpubEditorForm(epubData);

        progressBar.style.width = "100%";
        progressBar.innerText = "100%";
        statusText.innerText = "Đã tải xong thông tin sách.";
        document.getElementById("exportBulkBtn").classList.remove("hidden");
        document.getElementById("exportBulkBtn").innerText =
            "CẬP NHẬT VÀO THƯ VIỆN";
    } catch (err) {
        console.error(err);
        statusText.innerText = "Lỗi nạp sách: " + err.message;
    }
}

function openLibraryDB() {
    return new Promise((resolve, reject) => {
        const request = indexedDB.open("EpubReaderLocalDB", 2);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
    });
}

function getBookRecord(db, id) {
    return new Promise((resolve, reject) => {
        const tx = db.transaction("bookshelf", "readonly");
        const store = tx.objectStore("bookshelf");
        const req = store.get(id);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
    });
}

async function handleEpubSelect(e) {
    const files = e.target.files;
    if (!files.length) return;

    document.getElementById("progressCard").classList.remove("hidden");
    document.getElementById("clearAllBtn").classList.remove("hidden");
    document.getElementById("exportBulkBtn").classList.remove("hidden");

    const progressBar = document.getElementById("progressBar");
    const statusText = document.getElementById("statusText");

    for (let i = 0; i < files.length; i++) {
        const file = files[i];
        const fileId = "epub_" + Date.now() + "_" + i;

        statusText.innerText = t("epub_bulk.status_parsing")
            .replace("{current}", i + 1)
            .replace("{total}", files.length)
            .replace("{filename}", file.name);

        try {
            const zip = await JSZip.loadAsync(file);
            const epubData = await parseEpubMetadata(zip, file.name, fileId);
            epubFilesList.push(epubData);

            renderEpubEditorForm(epubData);

            let percent = Math.round(((i + 1) / files.length) * 100);
            progressBar.style.width = percent + "%";
            progressBar.innerText = percent + "%";
        } catch (err) {
            console.error(err);
            alert(
                t("epub_bulk.alert_error_read").replace(
                    "{filename}",
                    file.name,
                ) + err.message,
            );
        }
    }
    statusText.innerText = t("epub_bulk.status_loaded_ready").replace(
        "{count}",
        files.length,
    );
}

async function parseEpubMetadata(zip, filename, fileId) {
    const containerFile = zip.file("META-INF/container.xml");
    if (!containerFile)
        throw new Error("Không tìm thấy META-INF/container.xml");

    const containerText = await containerFile.async("text");
    const parser = new DOMParser();
    const containerDoc = parser.parseFromString(containerText, "text/xml");
    const opfPath = containerDoc
        .querySelector("rootfile")
        .getAttribute("full-path");

    const opfFile = zip.file(opfPath);
    if (!opfFile)
        throw new Error(`Không tìm thấy file định hình OPF tại: ${opfPath}`);
    const opfText = await opfFile.async("text");
    const opfDoc = parser.parseFromString(opfText, "text/xml");

    const opfDir = opfPath.includes("/")
        ? opfPath.substring(0, opfPath.lastIndexOf("/") + 1)
        : "";

    const title = opfDoc.querySelector("title, dc\\:title")?.textContent || "";
    const creator =
        opfDoc.querySelector("creator, dc\\:creator")?.textContent || "";
    const language =
        opfDoc.querySelector("language, dc\\:language")?.textContent || "";

    const descriptionNodes = opfDoc.querySelectorAll(
        "description, dc\\:description",
    );
    const description = Array.from(descriptionNodes)
        .map((node) => node.textContent)
        .join("\n");

    const subjects = Array.from(
        opfDoc.querySelectorAll("subject, dc\\:subject"),
    ).map((el) => el.textContent);

    let coverHref = "";
    let coverManifestItem = opfDoc.querySelector(
        'item[properties~="cover-image"]',
    );

    if (!coverManifestItem) {
        const coverMeta = opfDoc.querySelector('meta[name="cover"]');
        if (coverMeta) {
            const coverId = coverMeta.getAttribute("content");
            coverManifestItem =
                opfDoc.getElementById(coverId) ||
                opfDoc.querySelector(`item[id="${coverId}"]`);
        }
    }

    let coverBase64 = "";
    if (coverManifestItem) {
        const relativeCoverPath = coverManifestItem.getAttribute("href");
        const fullCoverPath = cleanRelativePath(opfDir + relativeCoverPath);
        const coverImgFile = zip.file(fullCoverPath);
        if (coverImgFile) {
            coverHref = fullCoverPath;
            const buffer = await coverImgFile.async("arraybuffer");
            coverBase64 = arrayBufferToBase64(
                buffer,
                getMimeType(fullCoverPath),
            );
        }
    }

    return {
        fileId,
        filename,
        zipInstance: zip,
        opfPath,
        opfDoc,
        metadata: {
            title,
            creator,
            language,
            description,
            subjects,
            coverHref,
            coverBase64,
        },
    };
}

function renderEpubEditorForm(epub) {
    const container = document.getElementById("epubEditorsContainer");
    const meta = epub.metadata;

    const card = document.createElement("div");
    card.className = "card shadow-sm epub-editor-card mb-4";
    card.id = epub.fileId;
    card.dataset.filename = epub.filename;

    card.innerHTML = `
        <div class="card-header bg-primary text-white fw-bold d-flex justify-content-between align-items-center">
            <span>📄 <span data-i18n="epub_bulk.label_filename">Tên tệp</span>: ${epub.filename}</span>
            <button class="btn btn-sm btn-danger ${isIframeMode ? "hidden" : ""}" data-i18n="epub_bulk.btn_skip_file" onclick="removeEpubCard('${epub.fileId}')">Bỏ qua file</button>
        </div>
        <div class="card-body">
            <div class="row g-3 mb-4 bg-light p-3 rounded border">
                <div class="col-md-2 text-center">
                    <h6 class="fw-bold text-secondary" data-i18n="epub_bulk.title_current_cover">Ảnh bìa hiện tại</h6>
                    <img id="prev_${epub.fileId}" class="img-fluid rounded border shadow-sm bg-white"  
                         src="${meta.coverBase64 || "https://placehold.co/120x160?text=No+Cover"}" style="max-height: 160px;">
                </div>
                <div class="col-md-10">
                    <table class="table table-sm table-bordered bg-white mb-2">
                        <tbody>
                            <tr><th width="150" class="table-secondary" data-i18n="epub_bulk.th_original_title">Tiêu đề gốc</th><td id="cell_title_${epub.fileId}">${meta.title || "-"}</td></tr>
                            <tr><th class="table-secondary" data-i18n="epub_bulk.th_original_author">Tác giả gốc</th><td id="cell_author_${epub.fileId}">${meta.creator || "-"}</td></tr>
                            <tr><th class="table-secondary" data-i18n="epub_bulk.th_language">Ngôn ngữ</th><td>${meta.language || "-"}</td></tr>
                            <tr><th class="table-secondary" data-i18n="epub_bulk.th_cover_path">Đường dẫn bìa</th><td class="text-monospace small" id="cell_path_${epub.fileId}">${meta.coverHref || "Không tìm thấy"}</td></tr>
                        </tbody>
                    </table>
                    <div class="small text-muted"><strong data-i18n="epub_bulk.label_original_desc">Mô tả gốc:</strong> <span style="white-space: pre-line;">${meta.description || "Trống"}</span></div>
                </div>
            </div>

            <form id="form_${epub.fileId}" onsubmit="event.preventDefault()">
                <div class="row">
                    <div class="col-md-6">
                        <div class="section">
                            <div class="section-title text-primary fw-bold mb-2" data-i18n="epub_bulk.section_basic_info">Thông tin cơ bản</div>
                            <div class="form-group mb-2">
                                <label>Title:</label>
                                <input type="text" class="form-control epub-title" value="${meta.title.replace(/"/g, "&quot;")}">
                            </div>
                            <div class="form-group mb-2">
                                <label>Author:</label>
                                <input type="text" class="form-control epub-author" value="${meta.creator.replace(/"/g, "&quot;")}">
                            </div>
                            <div class="form-group mb-2">
                                <label data-i18n="epub_bulk.th_language">Ngôn ngữ:</label>
                                <input type="text" class="form-control epub-language" value="${meta.language}">
                            </div>
                            <div class="form-group mb-2">
                                <label data-i18n="epub_bulk.label_cover_href_path">Cover Href (Đường dẫn lưu file ảnh):</label>
                                <input type="text" class="form-control epub-cover-href" value="${meta.coverHref}">
                            </div>
                            <div class="form-group mb-2">
                                <label class="d-block" data-i18n="epub_bulk.label_import_new_cover">Import Ảnh Bìa Mới (Cover Image):</label>
                                <input type="file" id="file_input_${epub.fileId}" accept="image/*" style="display: none" onchange="handleNewCover(this, '${epub.fileId}')">
                                <button type="button" class="btn btn-outline-primary btn-sm me-2" data-i18n="epub_bulk.btn_select_new_cover" onclick="document.getElementById('file_input_${epub.fileId}').click()">
                                    Chọn ảnh bìa mới đại diện
                                </button>
                                <span id="badge_${epub.fileId}" class="badge bg-secondary p-2" data-i18n="epub_bulk.badge_keep_original">Giữ nguyên gốc</span>
                            </div>
                        </div>
                    </div>

                    <div class="col-md-6">
                        <div class="section">
                            <div class="section-title text-primary fw-bold mb-2">
                                <span data-i18n="epub_bulk.section_genre">Thể loại</span> <small class="text-muted" data-i18n="epub_bulk.note_auto_index">*Tự động tăng chỉ mục</small>
                            </div>
                            <div class="genre-container" id="genre_container_${epub.fileId}">
                                ${meta.subjects
                                    .map(
                                        (sub, index) => `
                                    <div class="dynamic-item d-flex mb-2">
                                        <input type="text" class="key-input form-control form-control-sm w-auto me-2" value="${index + 1}" disabled style="max-width:50px;">
                                        <input type="text" class="value-input form-control form-control-sm subject-value me-2" value="${sub.replace(/"/g, "&quot;")}">
                                        <button type="button" class="btn btn-sm btn-danger" data-i18n="epub_bulk.btn_delete" onclick="removeGenreItem(this, '${epub.fileId}')">Xóa</button>
                                    </div>
                                `,
                                    )
                                    .join("")}
                            </div>
                            <button type="button" class="btn btn-sm btn-primary mt-2" data-i18n="epub_bulk.btn_add_genre" onclick="addGenreField('${epub.fileId}')">Thêm Thể Loại</button>
                        </div>

                        <div class="section mt-3">
                            <div class="section-title text-primary fw-bold mb-2" data-i18n="epub_bulk.section_desc">Mô tả & Giới thiệu</div>
                            <div class="form-group">
                                <textarea class="form-control epub-description" rows="5" style="font-size:0.9rem;" placeholder="Nhập mô tả, xuống dòng để tạo nhiều thẻ dc:description">${meta.description}</textarea>
                            </div>
                        </div>
                    </div>
                </div>
            </form>
        </div>
    `;
    container.appendChild(card);
    if (typeof applyI18n === "function") applyI18n();
}

function addGenreField(fileId) {
    const container = document.getElementById(`genre_container_${fileId}`);
    const nextIdx = container.children.length + 1;
    const div = document.createElement("div");
    div.className = "dynamic-item d-flex mb-2";

    div.innerHTML = `
        <input type="text" class="key-input form-control form-control-sm w-auto me-2" value="${nextIdx}" disabled style="max-width:50px;">
        <input type="text" class="value-input form-control form-control-sm subject-value me-2" placeholder="${typeof t === "function" ? t("epub_bulk.placeholder_new_genre") : "Thể loại mới"}">
        <button type="button" class="btn btn-sm btn-danger" data-i18n="epub_bulk.btn_delete" onclick="removeGenreItem(this, '${fileId}')">Xóa</button>
    `;
    container.appendChild(div);
    if (typeof applyI18n === "function") applyI18n();
}

function removeGenreItem(btn, fileId) {
    const container = document.getElementById(`genre_container_${fileId}`);
    btn.parentElement.remove();
    Array.from(container.children).forEach((item, idx) => {
        item.querySelector(".key-input").value = idx + 1;
    });
}

function handleNewCover(input, fileId) {
    const file = input.files[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = function (e) {
        document.getElementById(`prev_${fileId}`).src = e.target.result;
        const pathInput = document.querySelector(`#${fileId} .epub-cover-href`);
        const ext = file.name.split(".").pop().toLowerCase();

        if (!pathInput.value.trim()) {
            pathInput.value = `OEBPS/images/cover_custom.${ext}`;
        }

        const badge = document.getElementById(`badge_${fileId}`);
        badge.innerText =
            typeof t === "function"
                ? t("epub_bulk.badge_loaded_new_cover")
                : "Đã nạp ảnh mới";
        badge.className = "badge bg-success p-2";

        const epubObj = epubFilesList.find((x) => x.fileId === fileId);
        if (epubObj) {
            epubObj.newCoverBuffer = e.target.result;
            epubObj.newCoverFileObj = file;
        }
    };
    reader.readAsArrayBuffer(file);
}

function removeEpubCard(fileId) {
    document.getElementById(fileId).remove();
    epubFilesList = epubFilesList.filter((x) => x.fileId !== fileId);
    if (epubFilesList.length === 0) clearAll();
}

function clearAll() {
    document.getElementById("epubEditorsContainer").innerHTML = "";
    document.getElementById("importEpubFiles").value = "";
    document.getElementById("progressCard").classList.add("hidden");
    document.getElementById("clearAllBtn").classList.add("hidden");
    document.getElementById("exportBulkBtn").classList.add("hidden");
    epubFilesList = [];
    document.getElementById("statusText").innerText =
        typeof t === "function"
            ? t("epub_bulk.status_no_data")
            : "Chưa có dữ liệu";
}

async function exportAllEpubs() {
    if (!epubFilesList.length) return;

    const progressBar = document.getElementById("progressBar");
    const statusText = document.getElementById("statusText");
    progressBar.style.width = "0%";

    const isShortcut = !!epubFilesList[0]?.dbRecord?.isShortcut;
    const db = isIframeMode && !isShortcut ? await openLibraryDB() : null;
    let failed = false;

    for (let i = 0; i < epubFilesList.length; i++) {
        const epub = epubFilesList[i];

        statusText.innerText = isIframeMode
            ? "Đang tiến hành cập nhật dữ liệu..."
            : `Cập nhật: ${epub.filename}`;

        const form = document.getElementById(`form_${epub.fileId}`);
        if (!form) continue;

        const updatedTitle = form.querySelector(".epub-title").value.trim();
        const updatedAuthor = form.querySelector(".epub-author").value.trim();
        const updatedLang = form.querySelector(".epub-language").value.trim();
        const updatedCoverHref = form
            .querySelector(".epub-cover-href")
            .value.trim();
        const updatedDesc = form
            .querySelector(".epub-description")
            .value.trim();

        const updatedSubjects = Array.from(
            form.querySelectorAll(".subject-value"),
        )
            .map((input) => input.value.trim())
            .filter((val) => val !== "");

        let zip = epub.zipInstance;
        let opfDoc = epub.opfDoc;

        const titleNode = opfDoc.querySelector("title, dc\\:title");
        if (titleNode) titleNode.textContent = updatedTitle;

        const creatorNode = opfDoc.querySelector("creator, dc\\:creator");
        if (creatorNode) creatorNode.textContent = updatedAuthor;

        const langNode = opfDoc.querySelector("language, dc\\:language");
        if (langNode) langNode.textContent = updatedLang;

        Array.from(
            opfDoc.querySelectorAll("description, dc\\:description"),
        ).forEach((el) => el.remove());
        const metadataNode = opfDoc.querySelector("metadata");

        if (updatedDesc) {
            const descLines = updatedDesc
                .split("\n")
                .map((l) => l.trim())
                .filter((l) => l !== "");
            descLines.forEach((line) => {
                let descNode = opfDoc.createElement("dc:description");
                descNode.textContent = line;
                metadataNode.appendChild(descNode);
            });
        }

        Array.from(opfDoc.querySelectorAll("subject, dc\\:subject")).forEach(
            (el) => el.remove(),
        );
        updatedSubjects.forEach((sub) => {
            let subNode = opfDoc.createElement("dc:subject");
            subNode.textContent = sub;
            metadataNode.appendChild(subNode);
        });

        if (epub.newCoverBuffer && updatedCoverHref) {
            zip.file(updatedCoverHref, epub.newCoverBuffer);

            let itemNode = opfDoc.querySelector(
                `item[href="${updatedCoverHref}"]`,
            );
            if (!itemNode) {
                if (epub.metadata.coverHref) {
                    itemNode = opfDoc.querySelector(
                        `item[href="${epub.metadata.coverHref.replace(epub.opfPath.substring(0, epub.opfPath.lastIndexOf("/") + 1), "")}"]`,
                    );
                }

                if (itemNode) {
                    itemNode.setAttribute("href", updatedCoverHref);
                } else {
                    itemNode = opfDoc.createElement("item");
                    itemNode.setAttribute("id", "custom_added_cover");
                    itemNode.setAttribute("href", updatedCoverHref);
                    itemNode.setAttribute(
                        "media-type",
                        epub.newCoverFileObj.type ||
                            getMimeType(updatedCoverHref),
                    );
                    itemNode.setAttribute("properties", "cover-image");
                    opfDoc.querySelector("manifest").appendChild(itemNode);
                }
            }
            if (!itemNode.getAttribute("properties")) {
                itemNode.setAttribute("properties", "cover-image");
            }
            let metaCover = opfDoc.querySelector('meta[name="cover"]');
            if (!metaCover) {
                metaCover = opfDoc.createElement("meta");
                metaCover.setAttribute("name", "cover");
                metaCover.setAttribute("content", itemNode.getAttribute("id"));
                metadataNode.appendChild(metaCover);
            } else {
                metaCover.setAttribute("content", itemNode.getAttribute("id"));
            }
        }

        const serializer = new XMLSerializer();
        const updatedOpfText = serializer.serializeToString(opfDoc);
        zip.file(epub.opfPath, updatedOpfText);

        try {
            const contentBlob = await zip.generateAsync({
                type: "blob",
                mimeType: "application/epub+zip",
            });

            if (isIframeMode && epub.dbRecord?.isShortcut) {
                await saveEditedShortcut(epub.dbRecord, contentBlob, {
                    title: updatedTitle,
                    author: updatedAuthor,
                    genre: updatedSubjects[0] || "Unknown",
                    size: contentBlob.size,
                    coverDataUrl: epub.newCoverFileObj
                        ? await blobToDataUrl(epub.newCoverFileObj)
                        : epub.dbRecord.coverDataUrl,
                });
            } else if (isIframeMode && db) {
                const isLinkedBook = !!(
                    epub.dbRecord.sourcePath || epub.dbRecord.fileHandle
                );
                if (isLinkedBook) {
                    await localFileAccess.write(epub.dbRecord, contentBlob);
                }
                const updatedRecord = {
                    ...epub.dbRecord,
                    title: updatedTitle,
                    author: updatedAuthor,
                    genre: updatedSubjects[0] || "Unknown",
                    fileBlob: isLinkedBook ? null : contentBlob,
                    addedAt: Date.now(),
                    size: contentBlob.size,
                };

                if (epub.newCoverFileObj) {
                    updatedRecord.coverBlob = epub.newCoverFileObj;
                }

                await saveBookRecordToDB(db, updatedRecord);
            } else if (
                await saveCapacitorBlob(
                    contentBlob,
                    "[Edited] " + epub.filename,
                )
            ) {
                return;
            } else {
                const downloadAnchor = document.createElement("a");
                const objectUrl = URL.createObjectURL(contentBlob);
                downloadAnchor.href = objectUrl;
                downloadAnchor.download = "[Edited] " + epub.filename;
                document.body.appendChild(downloadAnchor);
                downloadAnchor.click();
                downloadAnchor.remove();
                URL.revokeObjectURL(objectUrl);
            }
        } catch (ex) {
            console.error(ex);
            failed = true;
            alert("Lỗi lưu file: " + epub.filename + ": " + ex.message);
        }

        let totalPercent = Math.round(((i + 1) / epubFilesList.length) * 100);
        progressBar.style.width = totalPercent + "%";
        progressBar.innerText = totalPercent + "%";
    }

    if (failed) {
        statusText.innerText = "Có file chưa được lưu. Hãy sửa lỗi rồi thử lại.";
        return;
    }

    statusText.innerText = "Hoàn thành!";

    if (isIframeMode) {
        setTimeout(() => {
            window.parent.postMessage({ action: "close_editor_iframe" }, "*");
        }, 800);
    }
}

function saveBookRecordToDB(db, record) {
    return new Promise((resolve, reject) => {
        const tx = db.transaction("bookshelf", "readwrite");
        const store = tx.objectStore("bookshelf");
        const request = store.put(record);
        request.onsuccess = () => resolve();
        request.onerror = () => reject(request.error);
    });
}

async function saveEditedShortcut(book, contentBlob, metadata) {
    await localFileAccess.write(book, contentBlob);
    const shortcuts = JSON.parse(
        localStorage.getItem(SHORTCUTS_KEY) || "[]",
    );
    const shortcutIndex = shortcuts.findIndex((item) => item.id === book.id);
    if (shortcutIndex === -1) {
        throw new Error("Không tìm thấy lối tắt sách trong thư viện.");
    }
    shortcuts[shortcutIndex] = { ...book, ...metadata };
    localStorage.setItem(SHORTCUTS_KEY, JSON.stringify(shortcuts));
}

function blobToDataUrl(blob) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ""));
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(blob);
    });
}

function cleanRelativePath(path) {
    const parts = path.split("/");
    const stack = [];
    for (const part of parts) {
        if (part === "." || part === "") continue;
        if (part === "..") {
            if (stack.length) stack.pop();
        } else {
            stack.push(part);
        }
    }
    return stack.join("/");
}

function getMimeType(filePath) {
    const ext = filePath.split(".").pop().toLowerCase();
    if (ext === "jpg" || ext === "jpeg") return "image/jpeg";
    if (ext === "png") return "image/png";
    if (ext === "gif") return "image/gif";
    if (ext === "webp") return "image/webp";
    return "application/octet-stream";
}

function arrayBufferToBase64(buffer, mimeType) {
    let binary = "";
    const bytes = new Uint8Array(buffer);
    for (let i = 0; i < bytes.byteLength; i++) {
        binary += String.fromCharCode(bytes[i]);
    }
    return `data:${mimeType};base64,` + btoa(binary);
}
