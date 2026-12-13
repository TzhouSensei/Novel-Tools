async function discoverLocaleMetadata(localeBase) {
    try {
        const response = await fetch(localeBase);
        if (!response.ok) return [];
        const html = await response.text();
        const doc = new DOMParser().parseFromString(html, "text/html");
        const files = Array.from(doc.querySelectorAll("a[href]"))
            .map((link) => {
                try {
                    const url = new URL(link.getAttribute("href"), localeBase);
                    const name = decodeURIComponent(url.pathname.split("/").pop() || "");
                    if (url.origin !== localeBase.origin ||
                        !url.pathname.startsWith(localeBase.pathname) ||
                        !/^[a-z0-9_-]+\.json$/i.test(name) ||
                        name.toLowerCase() === "language_template.json") return null;
                    return name;
                } catch (_) { return null; }
            })
            .filter(Boolean);
        return (await Promise.all(files.map(async (file) => {
            try {
                const res = await fetch(new URL(encodeURIComponent(file), localeBase));
                if (!res.ok) return null;
                const payload = await res.json();
                const metadata = Array.isArray(payload)
                    ? payload.find((item) => item && typeof item === "object" && "lang_code" in item)
                    : payload;
                if (!metadata || !metadata.lang_code) return null;
                return { ...metadata, file };
            } catch (error) {
                console.warn(`Không thể đọc plugin locale: ${file}`, error);
                return null;
            }
        }))).filter(Boolean);
    } catch (error) {
        // Plugin locales are optional; their absence must not block base language selection.
        console.warn("Không thể phát hiện plugin locale.", error);
        return [];
    }
}

document.addEventListener("DOMContentLoaded", async () => {
    const wrapper = document.querySelector(".lang-wrapper");
    if (!wrapper) return;

    wrapper.innerHTML = `
        <label class="lang-label" data-i18n="lang.option" for="lang-select"></label>
        <select id="lang-select" class="lang-select" onchange="setLang(this.value)"></select>
    `;

    const select = wrapper.querySelector("#lang-select");
    const scriptUrl = document.currentScript?.src ||
        document.querySelector('script[src*="/libs/i18n/lang.js"]')?.src ||
        new URL("./lang.js", location.href).href;
    const localeBase = new URL("./locale/", scriptUrl);

    try {
        let localeFiles = []; // Đổi const thành let

        // Chỉ thử quét thư mục khi không chạy trên Android/iOS native (vì WebView không trả về directory listing)
        try {
            const directoryResponse = await fetch(localeBase);
            if (directoryResponse.ok) {
                const directoryHTML = await directoryResponse.text();
                const directoryDocument = new DOMParser().parseFromString(directoryHTML, "text/html");
                localeFiles = Array.from(directoryDocument.querySelectorAll("a[href]"))
                    .map((link) => {
                        try {
                            const fileUrl = new URL(link.getAttribute("href"), localeBase);
                            const fileName = decodeURIComponent(fileUrl.pathname.split("/").pop() || "");
                            if (
                                fileUrl.origin !== localeBase.origin ||
                                !fileUrl.pathname.startsWith(localeBase.pathname) ||
                                !/^[a-z0-9-]+\.json$/i.test(fileName) ||
                                fileName.toLowerCase() === "index.json"
                            ) return null;
                            return fileName.slice(0, -5).toLowerCase();
                        } catch (error) {
                            return null;
                        }
                    })
                    .filter((code, index, all) => code && all.indexOf(code) === index);
            }
        } catch (_) {
            // Bỏ qua lỗi fetch thư mục trên Capacitor Android để chuyển sang fallback
        }

        if (!localeFiles.length) {
            const fallbackLocaleCodes = ["vi-vn", "en-us", "zh-cn", "ja-jp", "ko-kr", "th-th", "fr-fr", "de-de", "es-es", "ru-ru", "tr-tr", "id-id", "nl-nl", "hi-in", "la"];
            const validFallbackLocales = [];
            for (const code of fallbackLocaleCodes) {
                try {
                    const response = await fetch(new URL(`${encodeURIComponent(code)}.json`, localeBase));
                    if (!response.ok) continue;
                    const payload = await response.json();
                    const declaration = Array.isArray(payload)
                        ? payload.find((item) => item && typeof item === "object" && "lang_code" in item)
                        : payload;
                    if (declaration && declaration.lang_code && declaration.lang_display_name) {
                        validFallbackLocales.push(code);
                    }
                } catch {
                    // Bỏ qua nếu không tồn tại file ngôn ngữ này
                }
            }
            if (validFallbackLocales.length > 0) {
                console.warn("Using fallback locale list since directory listing failed.");
                localeFiles = validFallbackLocales; // Giữ nguyên mảng chuỗi (string[]) để khớp với dòng 111
            } else {
                throw new Error("Không tìm thấy tệp locale trong thư mục locale.");
            }
        }


        const metadata = await Promise.all(
            localeFiles.map(async (code) => {
                try {
                    const response = await fetch(new URL(`${encodeURIComponent(code)}.json`, localeBase));
                    if (!response.ok) return null;
                    const payload = await response.json();
                    const declaration = Array.isArray(payload)
                        ? payload.find((item) => item && typeof item === "object" && "lang_code" in item)
                        : payload;
                    if (!declaration || !declaration.lang_code || !declaration.lang_display_name) return null;
                    return {
                        lang_code: String(declaration.lang_code).toLowerCase(),
                        lang_display_name: String(declaration.lang_display_name),
                        display: declaration.display !== false
                    };
                } catch (error) {
                    console.warn(`Không thể đọc metadata locale: ${code}`, error);
                    return null;
                }
            })
        );

        // Detect plugin-only locale overrides separately; they do not become selectable base languages.
        const pluginLocaleBase = new URL("../../addons/i18n/locale/", scriptUrl);
        const pluginLocales = await discoverLocaleMetadata(pluginLocaleBase);
        window.PluginI18nLocales = pluginLocales;

        const visibleLanguages = metadata
            .filter((item) => item && item.display)
            .filter((item, index, all) =>
                all.findIndex((candidate) => candidate.lang_code === item.lang_code) === index
            );

        select.replaceChildren();
        visibleLanguages.forEach((language) => {
            const option = document.createElement("option");
            option.value = language.lang_code;
            option.textContent = language.lang_display_name;
            select.appendChild(option);
        });

        if (!visibleLanguages.length) throw new Error("Không tìm thấy locale có thể hiển thị.");

        const savedLang = (
            localStorage.getItem("lang") ||
            localStorage.getItem("language") ||
            ""
        ).toLowerCase();
        const selected = visibleLanguages.some((item) => item.lang_code === savedLang)
            ? savedLang
            : (visibleLanguages.some((item) => item.lang_code === "en-us")
                ? "en-us"
                : visibleLanguages[0].lang_code);
        select.value = selected;
    } catch (error) {
        console.error("Không thể dựng danh sách ngôn ngữ từ thư mục locale.", error);
        const savedLang = (
            localStorage.getItem("lang") ||
            localStorage.getItem("language") ||
            ""
        ).toLowerCase();
        select.innerHTML = '<option value="en-us">🇺🇸 English</option>';
        select.value = savedLang === "en-us" ? savedLang : "en-us";
    }
});