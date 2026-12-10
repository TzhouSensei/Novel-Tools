const capacitorConfigFile = {
    canPick: () => nativeBridge.canPick(),
    pick: async (options = {}) => nativeBridge.pickFile(options),
    save: async (blob, name) => nativeBridge.downloadFile(blob, name),
};
const appendixTypes = [
    ["item", "config.appendix_type_item", "appendix/item"],
    ["itemset", "config.appendix_type_itemset", "appendix/itemset"],
    ["character", "config.appendix_type_character", "appendix/character"],
    ["faction", "config.appendix_type_faction", "appendix/faction"],
    ["realms", "config.appendix_type_realms", "appendix/realms"],
    ["abilities", "config.appendix_type_abilities", "appendix/abilities"],
    ["skillset", "config.appendix_type_skillset", "appendix/skillset"],
    ["definition", "config.appendix_type_definition", "appendix/definition"],
    ["relations", "config.appendix_type_relations", "appendix/relations"],
    ["timeline", "config.appendix_type_timeline", "appendix/timeline"],
    ["systems", "config.appendix_type_systems", "appendix/systems"],
];

let appendixRowsLocalized = typeof langReady !== "undefined" && langReady;

function buildAppendixTypeRows(preserve) {
    const container = document.getElementById("appendixTypeContainer");
    const prev = {};
    if (preserve) {
        appendixTypes.forEach(([type]) => {
            const p = document.getElementById(`appendixPath_${type}`);
            const tn = document.getElementById(`appendixTocName_${type}`);
            if (p) prev[type + "_path"] = p.value;
            if (tn) prev[type + "_toc"] = tn.value;
        });
    }
    container.innerHTML = "";
    appendixTypes.forEach(([type, labelKey, defaultPath]) => {
        const label = t(labelKey);
        const pathVal =
            preserve && prev[type + "_path"] !== undefined
                ? prev[type + "_path"]
                : defaultPath;
        const tocVal =
            preserve && prev[type + "_toc"] !== undefined
                ? prev[type + "_toc"]
                : label;
        const row = document.createElement("div");
        row.className = "dynamic-item appendix-type-row";
        row.dataset.type = type;
        row.style.alignItems = "center";
        row.innerHTML = `
                        <span data-i18n="${labelKey}" style="min-width:110px; font-weight:600;">${label}</span>
                        <input type="text" id="appendixPath_${type}" placeholder="${t("config.appendix_path_ph")}" data-i18n-placeholder="config.appendix_path_ph" value="${pathVal}" style="flex:1; min-width:130px;">
                        <input type="text" id="appendixTocName_${type}" placeholder="${t("config.appendix_toc_ph")}" data-i18n-placeholder="config.appendix_toc_ph" value="${tocVal}" style="flex:1; min-width:120px;">
                    `;
        container.appendChild(row);
        document
            .getElementById(`appendixPath_${type}`)
            .addEventListener("change", () => updateAppendixFileRows(type));
    });
}
buildAppendixTypeRows();
if (typeof onI18nChange === "function") {
    onI18nChange(() => {
        buildAppendixTypeRows(appendixRowsLocalized);
        appendixRowsLocalized = true;
        if (
            typeof applyAppendixVisibility === "function" &&
            typeof appendixRenderState !== "undefined" &&
            appendixRenderState
        ) {
            applyAppendixVisibility();
        }
    });
}

function applyAppendixVisibility() {
    appendixTypes.forEach(([type]) => {
        const row = document.querySelector(
            `.appendix-type-row[data-type="${type}"]`,
        );
        if (row)
            row.style.display =
                appendixRenderState[type] === false ? "none" : "";
    });
}

function updateAppendixFileRows(type) {
    const pathInput = document.getElementById(`appendixPath_${type}`);
    const newPath = (pathInput?.value || "").trim().replace(/\/+$/, "");
    document
        .querySelectorAll(
            `.appendix-file-row[data-type="${type}"] .appendix-file-loc`,
        )
        .forEach((input) => {
            const base = input.dataset.base;
            if (base) input.value = `${newPath}/${base}`;
        });
}

function buildAppendixTocBlock(customAppendixData) {
    const container = document.getElementById("appendixTocContainer");
    container.innerHTML = "";
    const block = document.createElement("div");
    block.className = "toc-block";
    block.id = "appendixTocBlock";
    let inner = `
                    <div style="margin-bottom:10px;">
                        <strong data-i18n="config.appendix_toc_block_title">${t("config.appendix_toc_block_title")}</strong>
                    </div>
                `;
    appendixTypes.forEach(([type, labelKey]) => {
        const label = t(labelKey);
        if (appendixRenderState[type] === false) return;
        const fileMap =
            (customAppendixData && customAppendixData[`${type}appendix`]) || {};
        const rows = Object.keys(fileMap)
            .filter((k) => k !== "comment" && fileMap[k])
            .sort((a, b) => (parseInt(a) || 0) - (parseInt(b) || 0))
            .map((k) => {
                const loc = String(fileMap[k]);
                const base = loc.split("/").pop();
                return `
                                <div class="dynamic-item appendix-file-row" data-type="${type}">
                                    <input type="text" class="key-input" style="width:60px;" value="${k}" disabled>
                                    <input type="text" class="value-input appendix-file-loc" data-base="${base}" value="${loc}">
                                </div>
                            `;
            })
            .join("");
        const tocNameValue =
            (customAppendixData && customAppendixData[type]) || label;
        inner += `
                        <div class="appendix-toc-type" data-type="${type}" style="border:1px dashed var(--border, #ccc); border-radius:8px; padding:8px; margin-bottom:8px;">
                            <div class="form-group">
                                <label style="color:var(--primary, #2b6cb0)">${t("config.appendix_toc_name_label").replace("{label}", label)}</label>
                                <input type="text" class="appendix-toc-name" data-type="${type}" value="${tocNameValue}">
                            </div>
                            <div style="font-weight:600; font-size:0.85rem; margin-bottom:5px; color:var(--text-muted, #4a5568);" data-i18n="config.appendix_file_location">${t("config.appendix_file_location")}</div>
                            ${
                                rows ||
                                '<div style="font-size:0.85rem; color:var(--text-muted, gray);" data-i18n="config.appendix_no_files">' +
                                    t("config.appendix_no_files") +
                                    "</div>"
                            }
                        </div>
                    `;
    });
    block.innerHTML = inner;
    container.appendChild(block);
}

function updateAppendixTocVisibility() {
    const maker = document.getElementById("appendixIsFromCreator");
    const on =
        maker &&
        maker.checked &&
        document.getElementById("customTocEnabled").value === "true";
    const container = document.getElementById("appendixTocContainer");
    if (container) container.style.display = on ? "" : "none";
}
document.getElementById("customTocEnabled").addEventListener("change", () => {
    updateAppendixTocVisibility();
    updateCustomAppendixVisibility();
});
document
    .getElementById("appendixIsFromCreator")
    .addEventListener("change", updateAppendixModeVisibility);

const defaultTemplate = {
    toc_name: {},
    cover_href: "",
    custom_toc: {
        enabled: false,
        override_appendix: false,
        appendix: {},
    },
    author: "",
    genre: {},
    desc: {},
    title: "",
    language: "",
    generate_in_ebook: {},
    expand_parsing: false,
    render_appendix: false,
    appendix: {
        is_from_creator: false,
        render: {},
        path: {},
        custom_appendix: {},
    },
    parse: {
        parsing_type: "br-multiple",
        parent_tag: "p",
        child_tag: "p",
    },
};

let genCount = 0;
let tocBlockCounter = 1;

let importedZipInstance = null;
let hasVerifiedFile = false;
let creatorLinked = false;
let appendixRenderState = {};
let customTocLocked = false;
let coverFileBuffer = null;
let coverFileExt = "";

["importFile", "importZip", "importCover"].forEach((id) => {
    const input = document.getElementById(id);
    if (!input) return;

    input.addEventListener("click", async (event) => {
        if (!isCapacitorNative()) {
            return;
        }

        if (!capacitorConfigFile.canPick()) return;

        event.preventDefault();
        event.stopPropagation();

        let file;

        try {
            file = await capacitorConfigFile.pick({
                types:
                    id === "importCover"
                        ? ["image/*"]
                        : id === "importZip"
                          ? ["application/zip", "application/octet-stream"]
                          : ["application/json"],
                name:
                    id === "importCover"
                        ? "cover.jpg"
                        : id === "importZip"
                          ? "ebook_package.zip"
                          : "configuration.json",
            });
        } catch (error) {
            alert("Không thể chọn file native: " + error.message);
            return;
        }

        if (!file) return;

        const transfer = new DataTransfer();
        transfer.items.add(file);
        input.files = transfer.files;

        input.dispatchEvent(new Event("change", { bubbles: true }));
    });
});

window.onload = function () {};

document
    .getElementById("newTemplateBtn")
    .addEventListener("click", function () {
        loadDataToForm(defaultTemplate);
    });

document.getElementById("importFile").addEventListener("change", function (e) {
    const file = e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = function (e) {
        try {
            const json = JSON.parse(e.target.result);
            loadDataToForm(json);
        } catch (err) {
            alert("File JSON không hợp lệ hoặc sai định dạng!");
        }
    };
    reader.readAsText(file);
});

document.getElementById("importZip").addEventListener("change", function (e) {
    const file = e.target.files[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = function (evt) {
        JSZip.loadAsync(evt.target.result)
            .then(function (zip) {
                importedZipInstance = zip;
                refreshCustomAppendixFileOptions();
                hasVerifiedFile = false;
                if (zip.file(".verified")) {
                    hasVerifiedFile = true;
                }

                const verifiedBadge = document.getElementById("verifiedStatus");
                if (verifiedBadge) {
                    if (hasVerifiedFile) {
                        verifiedBadge.innerHTML = t("config.verified_found");
                        verifiedBadge.classList.remove("hidden");
                        verifiedBadge.classList.remove("badge-verified-no");
                        verifiedBadge.classList.add("badge-verified-yes");
                    } else {
                        verifiedBadge.innerHTML = t(
                            "config.verified_not_found",
                        );
                        verifiedBadge.classList.remove("hidden");
                        verifiedBadge.classList.remove("badge-verified-yes");
                        verifiedBadge.classList.add("badge-verified-no");
                    }
                }

                const statusBadge = document.getElementById("zipStatus");
                statusBadge.innerHTML = `${t("config.status_loaded")}: ${file.name}`;
                statusBadge.classList.remove("hidden");

                const configFile = zip.file("configuration.json");
                if (configFile) {
                    configFile.async("text").then(function (text) {
                        try {
                            loadDataToForm(JSON.parse(text));
                        } catch (e) {
                            loadDataToForm(defaultTemplate);
                        }
                    });
                } else {
                    loadDataToForm(defaultTemplate);
                }
            })
            .catch(function (err) {
                alert("Không thể đọc cấu trúc file ZIP này!");
            });
    };
    reader.readAsArrayBuffer(file);
});

document.getElementById("importCover").addEventListener("change", function (e) {
    const file = e.target.files[0];
    if (!file) return;

    coverFileExt = file.name.split(".").pop().toLowerCase();
    const reader = new FileReader();
    reader.onload = function (evt) {
        coverFileBuffer = evt.target.result;
        const badge = document.getElementById("coverStatus");
        badge.innerHTML = `${t("config.status_received")}: ${file.name}`;
        badge.classList.remove("hidden");

        document.getElementById("cover_href").value =
            `images/cover.${coverFileExt}`;
    };
    reader.readAsArrayBuffer(file);
});

document
    .getElementById("expandParsingEnabled")
    .addEventListener("change", function () {
        updateParseSectionVisibility();
    });

function updateParseSectionVisibility() {
    const enabled =
        document.getElementById("expandParsingEnabled").value === "true";
    const parseSection = document.getElementById("parseSection");
    if (enabled) {
        parseSection.classList.remove("hidden");
    } else {
        parseSection.classList.add("hidden");
    }
}

function updateAppendixModeVisibility() {
    const maker = document.getElementById("appendixIsFromCreator");
    const isFromCreator = maker ? maker.checked : false;
    const renderGroup = document.getElementById("renderAppendixGroup");
    const creatorBlock = document.getElementById("appendixCreatorBlock");
    const customBlock = document.getElementById("customAppendixBlock");
    if (renderGroup) renderGroup.classList.toggle("hidden", !isFromCreator);
    if (creatorBlock) creatorBlock.classList.toggle("hidden", !isFromCreator);
    if (customBlock) customBlock.classList.toggle("hidden", isFromCreator);
    updateAppendixTocVisibility();
    updateCustomAppendixVisibility();
}

function customTocIsOn() {
    const select = document.getElementById("customTocEnabled");
    return select ? select.value === "true" : false;
}

function updateCustomAppendixVisibility() {
    const customTocOn = customTocIsOn();

    document
        .querySelectorAll(".custom-appendix-scan-hint")
        .forEach((el) => el.classList.toggle("hidden", customTocOn));

    document
        .querySelectorAll(".custom-appendix-files-area")
        .forEach((el) => el.classList.toggle("hidden", !customTocOn));

    document.querySelectorAll(".custom-appendix-contain").forEach((input) => {
        input.disabled = !customTocOn;
    });
    document.querySelectorAll(".custom-appendix-contain").forEach((input) => {
        if (customTocOn) {
            input.disabled = false;
        } else {
            input.disabled = false;
            input.checked = true;
            input.disabled = true;
        }
    });
}

function customAppendixFileOrder(path) {
    const match = String(path).split("/").pop().match(/\d+/);
    return match ? parseInt(match[0], 10) : 999999;
}

function refreshCustomAppendixFileOptions() {
    const list = document.getElementById("customAppendixFileList");
    if (!list) return;
    if (!importedZipInstance) {
        list.innerHTML = "";
        return;
    }
    const names = Object.keys(importedZipInstance.files)
        .filter(
            (f) =>
                /\.(?:xhtml|html)$/i.test(f) &&
                !importedZipInstance.files[f].dir,
        )
        .sort();
    list.innerHTML = names
        .map((f) => `<option value="${f}"></option>`)
        .join("");
}

function normalizeCustomAppendixFolder(value) {
    return String(value || "")
        .trim()
        .replace(/\\/g, "/")
        .replace(/\/+$/, "");
}

function refreshCustomAppendixFolderFiles(folder) {
    const normalized = normalizeCustomAppendixFolder(folder);
    if (!importedZipInstance || !normalized) return [];
    return Object.keys(importedZipInstance.files)
        .filter(
            (f) =>
                f.startsWith(`${normalized}/`) &&
                /\.(?:xhtml|html)$/i.test(f) &&
                !importedZipInstance.files[f].dir,
        )
        .sort(
            (a, b) => customAppendixFileOrder(a) - customAppendixFileOrder(b),
        );
}

function addCustomAppendixFileRow(block, path, tocName) {
    const rows = block.querySelector(".custom-appendix-files");
    if (!rows) return;
    const row = document.createElement("div");
    row.className = "dynamic-item custom-appendix-file-row";
    const fileInput = document.createElement("input");
    fileInput.type = "text";
    fileInput.className = "custom-appendix-file";
    fileInput.setAttribute("list", "customAppendixFileList");
    fileInput.setAttribute(
        "data-i18n-placeholder",
        "config.custom_appendix_file_ph",
    );
    fileInput.placeholder = t(
        "config.custom_appendix_file_ph",
        "Đường dẫn file trong ZIP",
    );
    fileInput.value = path || "";
    const nameInput = document.createElement("input");
    nameInput.type = "text";
    nameInput.className = "custom-appendix-toc-name";
    nameInput.setAttribute(
        "data-i18n-placeholder",
        "config.custom_appendix_toc_name_ph",
    );
    nameInput.placeholder = t(
        "config.custom_appendix_toc_name_ph",
        "Tên trong ToC",
    );
    nameInput.value = tocName || "";
    const removeBtn = document.createElement("button");
    removeBtn.type = "button";
    removeBtn.className = "btn-danger";
    removeBtn.textContent = "✕";
    removeBtn.addEventListener("click", () => row.remove());
    row.appendChild(fileInput);
    row.appendChild(nameInput);
    row.appendChild(removeBtn);
    rows.appendChild(row);
}

function selectCustomAppendixFolderFiles(btn) {
    const block = btn.closest(".custom-appendix-type-block");
    if (!block) return;
    if (!importedZipInstance) {
        alert(t("config.custom_appendix_need_zip"));
        return;
    }
    const folderInput = block.querySelector(".custom-appendix-folder");
    const folder = normalizeCustomAppendixFolder(
        folderInput ? folderInput.value : "",
    );
    if (!folder) {
        alert(t("config.custom_appendix_need_folder"));
        return;
    }
    const existing = new Set(
        Array.from(block.querySelectorAll(".custom-appendix-file")).map(
            (input) => input.value.trim(),
        ),
    );
    refreshCustomAppendixFolderFiles(folder).forEach((f) => {
        if (existing.has(f)) return;
        addCustomAppendixFileRow(block, f, "");
    });
}

function removeCustomAppendixTypeBlock(btn) {
    const block = btn.closest(".custom-appendix-type-block");
    if (block) block.remove();
}

function nextCustomAppendixId() {
    let maxId = 0;
    document
        .querySelectorAll("#customAppendixContainer .custom-appendix-id")
        .forEach((input) => {
            const v = Number(input.value);
            if (isFinite(v) && v > maxId) maxId = v;
        });
    return maxId + 1;
}

function addCustomAppendixBlock(folder, entry) {
    const container = document.getElementById("customAppendixContainer");
    if (!container) return;
    const block = document.createElement("div");
    block.className = "custom-appendix-type-block";
    block.style.border = "1px solid var(--border, #e2e8f0)";
    block.style.borderRadius = "10px";
    block.style.padding = "10px";
    block.style.marginBottom = "10px";
    const head = document.createElement("div");
    head.className = "dynamic-item";
    const idInput = document.createElement("input");
    idInput.type = "number";
    idInput.className = "custom-appendix-id";
    idInput.min = "1";
    idInput.style.width = "70px";
    idInput.placeholder = t("config.custom_appendix_id_ph", "ID");
    const entryId = Number(entry && entry.id);
    idInput.value =
        isFinite(entryId) && entryId > 0
            ? String(entryId)
            : String(nextCustomAppendixId());
    const folderInput = document.createElement("input");
    folderInput.type = "text";
    folderInput.className = "custom-appendix-folder";
    folderInput.setAttribute(
        "data-i18n-placeholder",
        "config.custom_appendix_folder_ph",
    );
    folderInput.placeholder = t(
        "config.custom_appendix_folder_ph",
        "Đường dẫn folder",
    );
    folderInput.style.flex = "1";
    folderInput.style.minWidth = "140px";
    folderInput.value = folder || "";
    const nameInput = document.createElement("input");
    nameInput.type = "text";
    nameInput.className = "custom-appendix-name";
    nameInput.placeholder = t("config.appendix_toc_ph", "Tên ToC");
    nameInput.style.flex = "1";
    nameInput.style.minWidth = "120px";
    nameInput.value = entry && typeof entry.name === "string" ? entry.name : "";
    const removeBtn = document.createElement("button");
    removeBtn.type = "button";
    removeBtn.className = "btn-danger";
    removeBtn.textContent = "✕";
    removeBtn.addEventListener("click", () =>
        removeCustomAppendixTypeBlock(removeBtn),
    );
    head.appendChild(idInput);
    head.appendChild(folderInput);
    head.appendChild(nameInput);
    head.appendChild(removeBtn);
    block.appendChild(head);
    const containLabel = document.createElement("label");
    containLabel.className = "dynamic-item";
    containLabel.style.fontSize = "0.85rem";
    const containInput = document.createElement("input");
    containInput.type = "checkbox";
    containInput.className = "custom-appendix-contain";
    containInput.checked = !(
        entry &&
        (entry.is_contain_appendix_chapter_in_folder === false ||
            String(
                entry.is_contain_appendix_chapter_in_folder,
            ).toLowerCase() === "false")
    );
    containInput.disabled = !customTocIsOn();
    const containText = document.createElement("span");
    containText.textContent = t(
        "config.custom_appendix_contain_label",
        "Folder chứa chương phụ lục",
    );
    containLabel.appendChild(containInput);
    containLabel.appendChild(containText);
    block.appendChild(containLabel);
    const scanHint = document.createElement("div");
    scanHint.className = "custom-appendix-scan-hint";
    scanHint.style.fontSize = "0.8rem";
    scanHint.style.color = "var(--text-muted, #4a5568)";
    scanHint.style.margin = "4px 0";
    scanHint.textContent = t(
        "config.custom_appendix_auto_scan",
        "Custom ToC đang tắt: toàn bộ file XHTML bên trong folder được dùng làm chương phụ lục.",
    );
    block.appendChild(scanHint);
    const filesArea = document.createElement("div");
    filesArea.className = "custom-appendix-files-area";
    filesArea.style.marginTop = "6px";
    const rows = document.createElement("div");
    rows.className = "custom-appendix-files";
    filesArea.appendChild(rows);
    const actions = document.createElement("div");
    actions.className = "dynamic-item";
    const addFileBtn = document.createElement("button");
    addFileBtn.type = "button";
    addFileBtn.className = "btn-success";
    addFileBtn.textContent = t("config.btn_add_appendix_file");
    addFileBtn.addEventListener("click", () => {
        addCustomAppendixFileRow(block, "", "");
    });
    const selectAllBtn = document.createElement("button");
    selectAllBtn.type = "button";
    selectAllBtn.className = "btn-success";
    selectAllBtn.textContent = t("config.btn_select_all_files");
    selectAllBtn.addEventListener("click", () =>
        selectCustomAppendixFolderFiles(selectAllBtn),
    );
    actions.appendChild(addFileBtn);
    actions.appendChild(selectAllBtn);
    filesArea.appendChild(actions);
    block.appendChild(filesArea);
    if (
        entry &&
        entry.files_in_appendix &&
        typeof entry.files_in_appendix === "object" &&
        !Array.isArray(entry.files_in_appendix)
    ) {
        const filesMap = entry.files_in_appendix;
        Object.keys(filesMap)
            .filter((p) => p && p !== "comment")
            .sort(
                (a, b) =>
                    (Number(filesMap[a] && filesMap[a].id) || 999999) -
                    (Number(filesMap[b] && filesMap[b].id) || 999999),
            )
            .forEach((p) => {
                const meta = filesMap[p];
                addCustomAppendixFileRow(
                    block,
                    p,
                    meta && typeof meta === "object"
                        ? meta.name_in_toc || ""
                        : "",
                );
            });
    }
    container.appendChild(block);
    updateCustomAppendixVisibility();
}

function collectCustomAppendixJson() {
    const container = document.getElementById("customAppendixContainer");
    if (!container) return null;
    const items = Array.from(
        container.querySelectorAll(".custom-appendix-type-block"),
    )
        .map((block) => {
            const folderInput = block.querySelector(".custom-appendix-folder");
            const idInput = block.querySelector(".custom-appendix-id");
            const nameInput = block.querySelector(".custom-appendix-name");
            const containInput = block.querySelector(
                ".custom-appendix-contain",
            );
            const filesMap = {};
            let order = 0;
            block
                .querySelectorAll(".custom-appendix-file-row")
                .forEach((row) => {
                    const fileInput = row.querySelector(
                        ".custom-appendix-file",
                    );
                    const path = fileInput ? fileInput.value.trim() : "";
                    if (!path) return;
                    order += 1;
                    const rowName = row.querySelector(
                        ".custom-appendix-toc-name",
                    );
                    filesMap[path] = {
                        id: order,
                        name_in_toc: rowName ? rowName.value.trim() : "",
                    };
                });
            const folder = normalizeCustomAppendixFolder(
                folderInput ? folderInput.value : "",
            );
            const idNum = idInput ? Number(idInput.value) : NaN;
            const hasId = isFinite(idNum) && idNum > 0;
            const entry = {
                name:
                    nameInput && nameInput.value.trim()
                        ? nameInput.value.trim()
                        : "",
                is_contain_appendix_chapter_in_folder: containInput
                    ? containInput.checked
                    : true,
            };
            if (hasId) {
                entry.id = idNum;
            }
            if (Object.keys(filesMap).length > 0) {
                entry.files_in_appendix = filesMap;
            }
            return {
                folder: folder,
                entry: entry,
                order: hasId ? idNum : 0,
            };
        })
        .filter((item) => item.folder);
    items.sort((a, b) => {
        const va = a.order || 1000000;
        const vb = b.order || 1000000;
        return va - vb;
    });
    const result = {};
    items.forEach((item) => {
        result[item.folder] = item.entry;
    });
    return Object.keys(result).length > 0 ? result : null;
}

function loadCustomAppendixBlocks(raw) {
    const container = document.getElementById("customAppendixContainer");
    if (container) container.innerHTML = "";
    let source = raw;
    if (
        source &&
        typeof source === "object" &&
        !Array.isArray(source) &&
        source.path &&
        typeof source.path === "object" &&
        !Array.isArray(source.path) &&
        Object.keys(source.path).some((key) => {
            if (
                key === "name" ||
                key === "is_contain_appendix_chapter_in_folder" ||
                key === "files_in_appendix"
            ) {
                return false;
            }
            const value = source.path[key];
            return value && typeof value === "object";
        })
    ) {
        source = source.path;
    }
    if (source && typeof source === "object" && !Array.isArray(source)) {
        Object.keys(source).forEach((folder) => {
            if (folder === "comment" || folder === "path") return;
            const entry = source[folder];
            if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
                return;
            }
            addCustomAppendixBlock(
                normalizeCustomAppendixFolder(folder),
                entry,
            );
        });
    }
    updateAppendixModeVisibility();
    updateCustomAppendixVisibility();
    refreshCustomAppendixFileOptions();
}

function loadDataToForm(data) {
    document.getElementById("configForm").classList.remove("hidden");
    document.getElementById("exportBtn").classList.remove("hidden");
    document.getElementById("exportZipBtn").classList.remove("hidden");
    document.getElementById("editorPlaceholder").classList.add("hidden");

    document.getElementById("title").value = data.title || "";
    document.getElementById("author").value = data.author || "";
    document.getElementById("language").value = data.language || "";
    document.getElementById("cover_href").value = data.cover_href || "";
    document.getElementById("renderAppendix").checked =
        data.render_appendix === true;
    document.getElementById("overrideAppendix").checked =
        data.custom_toc?.override_appendix === true ||
        String(data.custom_toc?.override_appendix) === "true";
    document.getElementById("appendixIsFromCreator").checked =
        data.appendix?.is_from_creator === true ||
        String(data.appendix?.is_from_creator) === "true";
    appendixRenderState = {};
    appendixTypes.forEach(([type]) => {
        const renderValue = data.appendix?.render?.[type];
        appendixRenderState[type] =
            typeof renderValue === "boolean" ? renderValue : true;
    });
    applyAppendixVisibility();
    appendixTypes.forEach(([type, label, defaultPath]) => {
        document.getElementById(`appendixPath_${type}`).value =
            data.appendix?.path?.[type] || defaultPath;
        document.getElementById(`appendixTocName_${type}`).value =
            data.custom_toc?.appendix?.[type] || t(label);
    });

    const tocNameCont = document.getElementById("tocNameContainer");
    tocNameCont.innerHTML = "";
    if (data.toc_name) {
        Object.keys(data.toc_name).forEach((key) => {
            if (key !== "comment") addTocName(key, data.toc_name[key]);
        });
    }

    const genreCont = document.getElementById("genreContainer");
    genreCont.innerHTML = "";
    if (data.genre) {
        Object.keys(data.genre).forEach((key) => {
            if (key !== "comment") addGenre(data.genre[key]);
        });
    }

    const descCont = document.getElementById("descContainer");
    descCont.innerHTML = "";
    if (data.desc) {
        Object.keys(data.desc).forEach((key) => {
            if (key !== "comment") addDesc(data.desc[key]);
        });
    }

    const genCont = document.getElementById("genContainer");
    genCont.innerHTML = "";
    genCount = 0;
    if (data.generate_in_ebook) {
        Object.keys(data.generate_in_ebook).forEach((key) => {
            if (key !== "comment") addGen(data.generate_in_ebook[key]);
        });
    }
    checkGenLimit();

    customTocLocked =
        data.custom_toc?.locked === true ||
        String(data.custom_toc?.locked) === "true";
    const customTocSelect = document.getElementById("customTocEnabled");
    if (customTocLocked) {
        customTocSelect.value = "true";
        customTocSelect.disabled = true;
    } else {
        customTocSelect.disabled = false;
        customTocSelect.value = data.custom_toc?.enabled?.toString() || "false";
    }
    document.getElementById("tocNameSection").style.display = customTocLocked
        ? "none"
        : "";
    buildAppendixTocBlock(data.custom_toc?.appendix || {});
    updateAppendixTocVisibility();
    loadCustomAppendixBlocks(data.appendix?.custom_appendix);
    const customTocCont = document.getElementById("customTocContainer");
    customTocCont.innerHTML = "";

    tocBlockCounter = 1;
    if (data.custom_toc) {
        Object.keys(data.custom_toc).forEach((key) => {
            if (
                key === "comment" ||
                key === "enabled" ||
                key === "override_appendix" ||
                key === "appendix" ||
                key === "locked"
            ) {
                return;
            }
            addCustomTocBlock(key, data.custom_toc[key]);
        });
    }

    const expandParsingEnabled = document.getElementById(
        "expandParsingEnabled",
    );
    const expandParsingVal = data.expand_parsing || false;
    if (hasVerifiedFile) {
        expandParsingEnabled.value = "false";
        expandParsingEnabled.disabled = true;
    } else {
        expandParsingEnabled.value = expandParsingVal.toString();
        expandParsingEnabled.disabled = false;
    }

    const parseData = data.parse || {};
    document.getElementById("parsingType").value =
        parseData.parsing_type || "br-multiple";
    document.getElementById("parentTag").value =
        parseData.parent_tag === undefined || parseData.parent_tag === null
            ? "p"
            : parseData.parent_tag;
    document.getElementById("childTag").value = parseData.child_tag || "p";

    updateParseSectionVisibility();
}

function addTocName(key, value) {
    const container = document.getElementById("tocNameContainer");
    const div = document.createElement("div");
    div.className = "dynamic-item";
    div.innerHTML = `
                    <input type="text" class="key-input" style="width:120px; background:none;" placeholder="${t("config.placeholder_folder")}" value="${key}">
                    <input type="text" class="value-input" placeholder="${t("config.placeholder_display_name")}" value="${value}">
                    <button type="button" class="btn-danger" onclick="this.parentElement.remove()">${t("config.btn_delete")}</button>
                `;
    container.appendChild(div);
}

function addGenre(value) {
    const container = document.getElementById("genreContainer");
    const index = container.children.length + 1;
    const div = document.createElement("div");
    div.className = "dynamic-item";
    div.innerHTML = `
                    <input type="text" class="key-input" value="${index}" disabled>
                    <input type="text" class="value-input" placeholder="${t("config.placeholder_genre_name")}" value="${value}">
                    <button type="button" class="btn-danger" onclick="removeGenreItem(this)">${t("config.btn_delete")}</button>
                `;
    container.appendChild(div);
}
function removeGenreItem(btn) {
    btn.parentElement.remove();
    Array.from(document.getElementById("genreContainer").children).forEach(
        (item, idx) => {
            item.querySelector(".key-input").value = idx + 1;
        },
    );
}

function addDesc(value) {
    const container = document.getElementById("descContainer");
    const index = container.children.length + 1;
    const div = document.createElement("div");
    div.className = "dynamic-item";
    div.innerHTML = `
                    <input type="text" class="key-input" style="width:100px;" value="line_${index}" disabled>
                    <input type="text" class="value-input" placeholder="${t("config.placeholder_desc_content")}" value="${value}">
                    <button type="button" class="btn-danger" onclick="removeDescItem(this)">${t("config.btn_delete")}</button>
                `;
    container.appendChild(div);
}
function removeDescItem(btn) {
    btn.parentElement.remove();
    Array.from(document.getElementById("descContainer").children).forEach(
        (item, idx) => {
            item.querySelector(".key-input").value = `line_${idx + 1}`;
        },
    );
}

function addGen(value) {
    if (genCount >= 3) return;
    genCount++;

    const container = document.getElementById("genContainer");
    const div = document.createElement("div");
    div.className = "dynamic-item";
    div.innerHTML = `
                    <input type="text" class="key-input" value="${genCount}" disabled>
                    <select class="value-input">
                        <option value="toc" ${value === "toc" ? "selected" : ""}>toc</option>
                        <option value="cover" ${value === "cover" ? "selected" : ""}>cover</option>
                        <option value="desc" ${value === "desc" ? "selected" : ""}>desc</option>
                    </select>
                    <button type="button" class="btn-danger" onclick="removeGenItem(this)">${t("config.btn_delete")}</button>
                `;
    container.appendChild(div);
    checkGenLimit();
}
function removeGenItem(btn) {
    btn.parentElement.remove();
    genCount--;
    Array.from(document.getElementById("genContainer").children).forEach(
        (item, idx) => {
            item.querySelector(".key-input").value = idx + 1;
        },
    );
    checkGenLimit();
}

function getJsonConfigFromForm() {
    const config = {};
    config.cover_href = document.getElementById("cover_href").value;
    config.author = document.getElementById("author").value;
    config.title = document.getElementById("title").value;
    config.language = document.getElementById("language").value;
    config.render_appendix = document.getElementById("renderAppendix").checked;

    config.toc_name = {};
    Array.from(document.getElementById("tocNameContainer").children).forEach(
        (item) => {
            const k = item.querySelectorAll("input")[0].value.trim();
            const v = item.querySelectorAll("input")[1].value.trim();
            if (k) config.toc_name[k] = v;
        },
    );

    config.genre = {};
    Array.from(document.getElementById("genreContainer").children).forEach(
        (item) => {
            const k = item.querySelector(".key-input").value;
            const v = item.querySelector(".value-input").value.trim();
            config.genre[k] = v;
        },
    );

    config.desc = {};
    Array.from(document.getElementById("descContainer").children).forEach(
        (item) => {
            const k = item.querySelector(".key-input").value;
            const v = item.querySelector(".value-input").value.trim();
            config.desc[k] = v;
        },
    );

    config.generate_in_ebook = {};
    Array.from(document.getElementById("genContainer").children).forEach(
        (item) => {
            const k = item.querySelector(".key-input").value;
            const v = item.querySelector(".value-input").value;
            config.generate_in_ebook[k] = v;
        },
    );

    config.custom_toc = {
        enabled: customTocLocked
            ? true
            : document.getElementById("customTocEnabled").value === "true",
        override_appendix: document.getElementById("overrideAppendix").checked,
        locked: customTocLocked,
        appendix: {},
    };
    config.appendix = {
        is_from_creator: document.getElementById("appendixIsFromCreator")
            .checked,
        render: { ...appendixRenderState },
        path: {},
    };
    appendixTypes.forEach(([type, label, defaultPath]) => {
        const tocName = document
            .getElementById(`appendixTocName_${type}`)
            .value.trim();
        if (tocName) config.custom_toc.appendix[type] = tocName;
        config.appendix.path[type] =
            document.getElementById(`appendixPath_${type}`).value.trim() ||
            defaultPath;
        const fileMap = {};
        document
            .querySelectorAll(
                `.appendix-file-row[data-type="${type}"] .appendix-file-loc`,
            )
            .forEach((input, index) => {
                const loc = input.value.trim();
                if (loc) fileMap[String(index + 1)] = loc;
            });
        if (Object.keys(fileMap).length) {
            config.custom_toc.appendix[`${type}appendix`] = fileMap;
        }
    });
    const customAppendixJson = collectCustomAppendixJson();
    if (customAppendixJson) {
        config.appendix.custom_appendix = customAppendixJson;
    }

    Array.from(document.getElementById("customTocContainer").children).forEach(
        (block) => {
            const visibleKey =
                block.querySelector(".toc-visible-key").value.trim() ||
                block.dataset.id;
            const blockId = block.dataset.id;

            config.custom_toc[visibleKey] = {
                id: blockId,
                chapter_id: {},
            };

            Array.from(
                block.querySelectorAll(".chapter-list .dynamic-item"),
            ).forEach((chapItem) => {
                const ck = chapItem.querySelector(".chap-key").value;
                const cv = chapItem.querySelector(".chap-val").value.trim();
                config.custom_toc[visibleKey].chapter_id[ck] = cv;
            });
        },
    );

    const expandParsingEnabled = document.getElementById(
        "expandParsingEnabled",
    );
    if (hasVerifiedFile) {
        config.expand_parsing = false;
    } else {
        config.expand_parsing = expandParsingEnabled.value === "true";
    }

    if (config.expand_parsing) {
        config.parse = {
            parsing_type: document.getElementById("parsingType").value,
            parent_tag: document.getElementById("parentTag").value,
            child_tag: document.getElementById("childTag").value,
        };
    }

    return config;
}

window.addEventListener("message", function (event) {
    if (!event.data || event.data.action !== "creator_config") return;
    creatorLinked = true;
    hasVerifiedFile = true;
    loadDataToForm(event.data.config || defaultTemplate);
    document.getElementById("appendixIsFromCreator").checked = true;
    updateAppendixModeVisibility();
    document.getElementById("nextParserBtn").classList.remove("hidden");
});
document.getElementById("nextParserBtn").addEventListener("click", function () {
    window.parent.postMessage(
        {
            action: "configuration_export_zip",
            config: getJsonConfigFromForm(),
            toParser: true,
        },
        "*",
    );
});

function checkGenLimit() {
    const btn = document.getElementById("addGenBtn");
    if (genCount >= 3) {
        btn.disabled = true;
        btn.style.opacity = 0.5;
    } else {
        btn.disabled = false;
        btn.style.opacity = 1;
    }
}

function addCustomTocBlock(visibleKey = "", blockData = null) {
    const container = document.getElementById("customTocContainer");
    const currentId = tocBlockCounter++;
    const displayKey = visibleKey || currentId.toString();

    const block = document.createElement("div");
    block.className = "toc-block";
    block.dataset.id = currentId;

    block.innerHTML = `
                    <div style="display:flex; justify-content:space-between; margin-bottom:10px;">
                        <strong>ToC Block (ID: <span class="block-id-text">${currentId}</span>)</strong>
                        <button type="button" class="btn-danger" style="padding:4px 8px;" onclick="removeTocBlock(this)">${t("config.btn_delete_block")}</button>
                    </div>
                    <div class="form-group">
                        <label style="color:var(--primary, #2b6cb0)">${t("config.display_key")}:</label>
                        <input type="text" class="toc-visible-key" value="${displayKey}" placeholder="${t("config.placeholder_change_key")}">
                    </div>
                    <div class="chapter-container">
                        <div style="font-weight:600; font-size:0.85rem; margin-bottom:5px; color:var(--text-muted, #4a5568);">CHAPTER_ID LIST:</div>
                        <div class="chapter-list"></div>
                        <button type="button" class="btn-primary" style="padding:4px 8px; margin-top:5px; font-size:0.8rem;" onclick="addChapterRow(this, '', '')">${t("config.btn_add_chapter")}</button>
                    </div>
                `;

    container.appendChild(block);

    const chapterListCont = block.querySelector(".chapter-list");
    if (blockData && blockData.chapter_id) {
        Object.keys(blockData.chapter_id).forEach((cKey) => {
            if (cKey !== "comment")
                addChapterRow(
                    chapterListCont,
                    cKey,
                    blockData.chapter_id[cKey],
                );
        });
    } else {
        addChapterRow(chapterListCont, "1", "");
    }

    reIndexTocBlocks();
}
function removeTocBlock(btn) {
    btn.closest(".toc-block").remove();
    reIndexTocBlocks();
}

function reIndexTocBlocks() {
    tocBlockCounter = 1;
    Array.from(document.getElementById("customTocContainer").children).forEach(
        (block) => {
            const id = tocBlockCounter++;
            block.dataset.id = id;
            block.querySelector(".block-id-text").innerText = id;
        },
    );
}

function addChapterRow(target, key = "", value = "") {
    let listContainer = target.classList.contains("chapter-list")
        ? target
        : target.parentElement.querySelector(".chapter-list");
    const index = listContainer.children.length + 1;
    const finalKey = key || index.toString();

    const div = document.createElement("div");
    div.className = "dynamic-item";
    div.innerHTML = `
                    <input type="text" class="key-input chap-key" style="width:60px;" value="${finalKey}" disabled>
                    <input type="text" class="value-input chap-val" placeholder="file_location" value="${value}">
                    <button type="button" class="btn-danger" style="padding:5px 8px;" onclick="removeChapterRow(this)">${t("config.btn_delete")}</button>
                `;
    listContainer.appendChild(div);
}
function removeChapterRow(btn) {
    const listContainer = btn.parentElement.parentElement;
    btn.parentElement.remove();
    Array.from(listContainer.children).forEach((item, idx) => {
        item.querySelector(".chap-key").value = idx + 1;
    });
}

document
    .getElementById("exportBtn")
    .addEventListener("click", async function () {
        const config = getJsonConfigFromForm();
        const content = new Blob([JSON.stringify(config, null, 4)], {
            type: "application/json",
        });
        if (await capacitorConfigFile.save(content, "configuration.json")) {
            return;
        }
        const dataStr = URL.createObjectURL(content);
        const downloadAnchor = document.createElement("a");
        downloadAnchor.setAttribute("href", dataStr);
        downloadAnchor.setAttribute("download", "configuration.json");
        document.body.appendChild(downloadAnchor);
        downloadAnchor.click();
        downloadAnchor.remove();
        URL.revokeObjectURL(dataStr);
    });

document
    .getElementById("exportZipBtn")
    .addEventListener("click", async function () {
        if (creatorLinked) {
            window.parent.postMessage(
                {
                    action: "configuration_export_zip",
                    config: getJsonConfigFromForm(),
                },
                "*",
            );
            return;
        }
        let zip = importedZipInstance ? importedZipInstance : new JSZip();
        let config = getJsonConfigFromForm();

        if (coverFileBuffer && coverFileExt !== "") {
            const coverPath = `images/cover.${coverFileExt}`;
            config.cover_href = coverPath;
            zip.file(coverPath, coverFileBuffer);
        }

        zip.file("configuration.json", JSON.stringify(config, null, 4));

        if (!zip.file(".verified")) {
            zip.file(".verified", "");
        }

        zip.generateAsync({ type: "blob" })
            .then(async function (content) {
                if (
                    await capacitorConfigFile.save(content, "ebook_package.zip")
                ) {
                    return;
                }
                const downloadAnchor = document.createElement("a");
                downloadAnchor.href = URL.createObjectURL(content);
                downloadAnchor.download = "ebook_package.zip";
                document.body.appendChild(downloadAnchor);
                downloadAnchor.click();
                downloadAnchor.remove();
                URL.revokeObjectURL(downloadAnchor.href);
            })
            .catch(function (err) {
                alert("Có lỗi xảy ra khi build tập tin ZIP: " + err.message);
            });
    });
