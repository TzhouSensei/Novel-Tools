(function (root) {
    "use strict";

    function normalize(payload) {
        if (!Array.isArray(payload)) {
            return {
                metadata: payload && typeof payload === "object" ? payload : {},
                translations:
                    payload && typeof payload === "object" ? payload : {},
            };
        }
        const metadata =
            payload.find(
                (item) =>
                    item && typeof item === "object" && "lang_code" in item,
            ) || {};
        const translations =
            payload.find(
                (item) => item && typeof item === "object" && item !== metadata,
            ) || {};
        return { metadata, translations };
    }

    function deepMerge(base, overlay) {
        const result = { ...(base || {}) };
        Object.entries(overlay || {}).forEach(([key, value]) => {
            if (
                value &&
                typeof value === "object" &&
                !Array.isArray(value) &&
                result[key] &&
                typeof result[key] === "object" &&
                !Array.isArray(result[key])
            ) {
                result[key] = deepMerge(result[key], value);
            } else {
                result[key] = value;
            }
        });
        return result;
    }

    function resolveLanguage(originalPayload, pluginPayload, selectedLang) {
        const original = normalize(originalPayload);
        const plugin = normalize(pluginPayload);
        const metadata = plugin.metadata || {};
        const targetLang = String(
            metadata.plugin_lang_code_overrided || "",
        ).toLowerCase();
        const activeLang = String(
            selectedLang || original.metadata.lang_code || "",
        ).toLowerCase();

        if (
            metadata.plugin_override_mode !== true ||
            !targetLang ||
            targetLang !== activeLang
        ) {
            return {
                lang_code: original.metadata.lang_code || activeLang,
                translations: original.translations,
                metadata: original.metadata,
                overridden: false,
            };
        }

        // The plugin locale replaces the language for this plugin only.
        // Deep-merge guarantees that missing keys fall back to the original language.
        return {
            lang_code: metadata.lang_code || targetLang,
            translations: deepMerge(original.translations, plugin.translations),
            metadata: { ...original.metadata, ...metadata },
            overridden: true,
        };
    }

    function applyOverride(originalPayload, pluginPayload, selectedLang) {
        const original = normalize(originalPayload);
        const plugin = normalize(pluginPayload);
        const language = resolveLanguage(
            originalPayload,
            pluginPayload,
            selectedLang,
        );
        const textOverride = plugin.metadata.override || {};
        const textOverrideEnabled = textOverride.override_mode === true;
        const textTarget = String(
            textOverride.lang_code_overrided || "",
        ).toLowerCase();
        const activeLang = String(
            selectedLang || original.metadata.lang_code || "",
        ).toLowerCase();

        // Keep the legacy text-override switch independent from plugin language selection.
        if (textOverrideEnabled && (!textTarget || textTarget === activeLang)) {
            return deepMerge(language.translations, plugin.translations);
        }
        return language.translations;
    }

    async function load(options) {
        const { originalUrl, pluginLocaleUrl, selectedLang } = options || {};
        if (!originalUrl || !pluginLocaleUrl) {
            throw new TypeError("originalUrl và pluginLocaleUrl là bắt buộc.");
        }
        const [originalResponse, pluginResponse] = await Promise.all([
            fetch(originalUrl),
            fetch(pluginLocaleUrl),
        ]);
        if (!originalResponse.ok)
            throw new Error(
                `Không tải được locale gốc: HTTP ${originalResponse.status}`,
            );
        if (!pluginResponse.ok)
            throw new Error(
                `Không tải được locale plugin: HTTP ${pluginResponse.status}`,
            );
        const [originalPayload, pluginPayload] = await Promise.all([
            originalResponse.json(),
            pluginResponse.json(),
        ]);
        return applyOverride(originalPayload, pluginPayload, selectedLang);
    }

    root.PluginI18n = {
        normalize,
        deepMerge,
        resolveLanguage,
        applyOverride,
        load,
    };
})(typeof window !== "undefined" ? window : globalThis);
