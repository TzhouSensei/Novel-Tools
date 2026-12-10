let translations = {};

let langReady = false;

let currentLang = "en-us";
let baseTranslations = {};
const pluginTranslations = new Map();
const i18nFallbacks = {
    "spa.plugin.mode": "Plugin Mode",
    "spa.plugin.enabled": "Plugin Mode: Unlocked",
    "spa.plugin.add": "Add Plugin",
    "spa.plugin.warningTitle": "Enable plugins at your own risk",
    "spa.plugin.warningBody":
        "Third-party plugins can contain malicious code, steal data, or damage this application. Use only plugins from sources you trust. The application developers are not responsible for damage caused by unfamiliar plugins.",
    "spa.plugin.warningAcknowledge": "I understand and accept these risks.",
    "spa.plugin.warningCancel": "Cancel",
    "spa.plugin.warningConfirm": "Unlock Plugin Mode",
};

const currentScriptUrl = document.currentScript
    ? document.currentScript.src
    : "";

function normalizeLocalePayload(payload) {
    if (!Array.isArray(payload)) {
        return {
            metadata: payload && typeof payload === "object" ? payload : {},
            translations: payload && typeof payload === "object" ? payload : {}
        };
    }

    const metadata = payload.find(
        (item) => item && typeof item === "object" && "lang_code" in item
    ) || {};
    const dictionary = payload.find(
        (item) => item && typeof item === "object" && item !== metadata
    ) || {};

    return { metadata, translations: dictionary };
}

async function loadLang(lang) {
    const path = new URL(`./locale/${encodeURIComponent(lang)}.json`, currentScriptUrl).href;

    try {
        const res = await fetch(path);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);

        const payload = normalizeLocalePayload(await res.json());
        baseTranslations = payload.translations;
        translations = composeTranslations();
        currentLang = payload.metadata.lang_code || lang;
        document.documentElement.lang = currentLang;
        langReady = true;

        applyI18n();
        syncLangSelect(currentLang);
        i18nListeners.forEach((fn) => fn(currentLang, translations, payload.metadata));
        broadcastLang(currentLang);
    } catch (err) {
        console.error(`Không thể tải file ngôn ngữ: ${lang}.json`, err);
    }
}

function t(key, fallback = key) {
    if (translations[key] !== undefined) return translations[key];

    const parts = key.split(".");
    let value = parts.reduce((obj, part) => {
        return obj && obj[part] !== undefined ? obj[part] : undefined;
    }, translations);

    if (value !== undefined && typeof value !== "object") return value;

    let obj = translations;
    for (let i = 0; i < parts.length - 1; i++) {
        obj = obj && obj[parts[i]] !== undefined ? obj[parts[i]] : undefined;
        if (!obj || typeof obj !== "object") break;

        const rest = parts.slice(i + 1).join(".");
        if (obj[rest] !== undefined && typeof obj[rest] !== "object") return obj[rest];
    }
    const pluginKey = /^plugin\.([a-z0-9_]+)\.(.+)$/.exec(key);
    if (pluginKey) {
        const dictionary = pluginTranslations
            .get(pluginKey[1])
            ?.get(String(currentLang).toLowerCase());
        if (dictionary) {
            if (dictionary[pluginKey[2]] !== undefined) {
                return dictionary[pluginKey[2]];
            }
            const pluginValue = pluginKey[2].split(".").reduce(
                (value, part) =>
                    value && value[part] !== undefined ? value[part] : undefined,
                dictionary,
            );
            if (pluginValue !== undefined && typeof pluginValue !== "object") {
                return pluginValue;
            }
        }
    }
    return typeof value === "object"
        ? fallback
        : (value ?? i18nFallbacks[key] ?? fallback);
}

function composeTranslations() {
    return baseTranslations;
}

function refreshPluginTranslations() {
    translations = composeTranslations();
    applyI18n();
    i18nListeners.forEach((fn) => fn(currentLang, translations, {}));
}

function registerPluginLocale(id, lang, dictionary) {
    if (
        typeof id !== "string" ||
        !/^[a-z0-9_]+$/.test(id) ||
        typeof lang !== "string" ||
        !/^[a-z0-9_-]+$/i.test(lang) ||
        !dictionary ||
        typeof dictionary !== "object" ||
        Array.isArray(dictionary)
    ) {
        throw new TypeError("Invalid plugin localization registration.");
    }
    let locales = pluginTranslations.get(id);
    if (!locales) {
        locales = new Map();
        pluginTranslations.set(id, locales);
    }
    locales.set(lang.toLowerCase(), dictionary);
    refreshPluginTranslations();
}

function unregisterPluginLocale(id) {
    if (pluginTranslations.delete(id)) refreshPluginTranslations();
}

function applyI18n() {
    if (!translations || Object.keys(translations).length === 0) return;
    const put = (el, val) => {
        if (val === undefined || val === null || val === el.getAttribute("data-i18n")) return;
        el.innerText = val;
    };
    document.querySelectorAll("[data-i18n]").forEach((el) => {
        const key = el.getAttribute("data-i18n");
        put(el, t(key));
    });
    document.querySelectorAll("[data-i18n-title]").forEach((el) => {
        const key = el.getAttribute("data-i18n-title");
        const val = t(key);
        if (val !== key) el.title = val;
    });
    document.querySelectorAll("[data-i18n-placeholder]").forEach((el) => {
        const key = el.getAttribute("data-i18n-placeholder");
        const val = t(key);
        if (val !== key) el.placeholder = val;
    });
}

function setLang(lang) {
    localStorage.setItem("lang", lang);
    loadLang(lang);
}

const i18nListeners = [];
loadLang(localStorage.getItem("lang") || "en-us");

function onI18nChange(fn) {
    i18nListeners.push(fn);
}

function syncLangSelect(lang) {
    const select = document.querySelector("#lang-select, .lang-select");
    if (select && Array.from(select.options).some((option) => option.value === lang)) {
        select.value = lang;
    }
}

function broadcastLang(lang) {
    const payload = { action: "i18n_lang", lang: lang };
    try {
        if (window.parent && window.parent !== window) window.parent.postMessage(payload, "*");
    } catch (err) {}
    try {
        document.querySelectorAll("iframe").forEach((frame) => {
            if (frame.contentWindow) frame.contentWindow.postMessage(payload, "*");
        });
    } catch (err) {}
}

window.addEventListener("message", (e) => {
    const data = e.data;
    if (!data || data.action !== "i18n_lang") return;
    if (typeof data.lang !== "string" || data.lang === currentLang) return;
    setLang(data.lang);
});

// Expose the parser for plugin runtimes that share the same locale declaration format.
window.I18nLocale = window.I18nLocale || {};
window.I18nLocale.normalize = normalizeLocalePayload;
window.I18nLocale.deepMerge = function deepMerge(base, override) {
    const result = Array.isArray(base) ? base.slice() : { ...(base || {}) };
    Object.entries(override || {}).forEach(([key, value]) => {
        if (
            value && typeof value === "object" && !Array.isArray(value) &&
            result[key] && typeof result[key] === "object" && !Array.isArray(result[key])
        ) {
            result[key] = deepMerge(result[key], value);
        } else {
            result[key] = value;
        }
    });
    return result;
};
window.I18nPlugins = Object.freeze({
    register: registerPluginLocale,
    unregister: unregisterPluginLocale,
});