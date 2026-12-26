(function () {
    "use strict";

    var STORAGE_KEY = "novel-tools-theme";
    var LEVEL_STORAGE_KEY = "novel-tools-theme-level";
    var CHANNEL_NAME = "novel-tools-theme";

    var THEMES = [
        "",
        "dark",
        "deep",
        "ocean",
        "forest",
        "sunset",
        "sakura",
        "sepia",
        "noir",
        "cyber",
        "nord",
        "dracula",
        "solarized-light",
        "solarized-dark",
        "monokai",
        "gruvbox",
        "catppuccin",
        "mint",
        "lavender",
        "coffee",
        "rose-pine",
        "tokyo-night",
        "everforest",
        "kanagawa",
        "ancient-china",
        "old-babel",
        "dark-fantasy",
        "bagua-field",
        "pixelated",
    ];

    var DARK_THEMES = [
        "dark",
        "deep",
        "ocean",
        "forest",
        "sunset",
        "noir",
        "cyber",
        "nord",
        "dracula",
        "solarized-dark",
        "monokai",
        "gruvbox",
        "catppuccin",
        "coffee",
        "rose-pine",
        "tokyo-night",
        "everforest",
        "kanagawa",
        "old-babel",
        "dark-fantasy",
        "bagua-field",
        "pixelated",
    ];

    var THEME_LABELS = {
        "": "Default",
        dark: "Dark",
        deep: "Deep",
        ocean: "Ocean",
        forest: "Forest",
        sunset: "Sunset",
        sakura: "Sakura",
        sepia: "Sepia",
        noir: "Noir",
        cyber: "Cyber",
        nord: "Nord",
        dracula: "Dracula",
        "solarized-light": "Solarized Light",
        "solarized-dark": "Solarized Dark",
        monokai: "Monokai",
        gruvbox: "Gruvbox",
        catppuccin: "Catppuccin",
        mint: "Mint",
        lavender: "Lavender",
        coffee: "Coffee",
        "rose-pine": "Rosé Pine",
        "tokyo-night": "Tokyo Night",
        everforest: "Everforest",
        kanagawa: "Kanagawa",
        "ancient-china": "Ancient China",
        "old-babel": "Old Babel",
        "dark-fantasy": "Dark Fantasy",
        "bagua-field": "Bagua Field",
        pixelated: "Pixelated",
    };

    var IMAGE_THEMES = {
        "ancient-china": "ancient_china",
        "old-babel": "old_babel",
        "dark-fantasy": "dark_fantasy",
        "bagua-field": "bagua_field",
        pixelated: "pixelated",
    };

    var CUSTOM_THEMES = {};
    var listeners = [];
    var channel = null;

    try {
        if (typeof BroadcastChannel !== "undefined") {
            channel = new BroadcastChannel(CHANNEL_NAME);
        }
    } catch (e) {}

    function sanitizeCssId(id) {
        return String(id || "")
            .trim()
            .toLowerCase()
            .replace(/[^a-z0-9_-]/g, "_");
    }

    function buildThemeCssText(id, spec) {
        var vars = spec.variables || {};
        var lines = [];
        for (var key in vars) {
            if (!Object.prototype.hasOwnProperty.call(vars, key)) continue;
            if (!/^--[a-z0-9-]+$/i.test(key)) continue;
            var val = String(vars[key]).replace(/[;{}<>]/g, "");
            lines.push("    " + key + ": " + val + ";");
        }
        if (spec.isDark) {
            lines.push("    color-scheme: dark;");
        }
        return (
            ":root." + id + ",\nbody." + id + " {\n" + lines.join("\n") + "\n}"
        );
    }

    function getTheme() {
        try {
            var saved = localStorage.getItem(STORAGE_KEY);
            if (saved !== null && THEMES.indexOf(saved) !== -1) {
                return saved;
            }
        } catch (e) {}
        return "";
    }

    function getLevel() {
        try {
            var saved = localStorage.getItem(LEVEL_STORAGE_KEY);
            if (saved === "image" || saved === "minimal") {
                return saved;
            }
        } catch (e) {}
        return "minimal";
    }

    function hasImage(theme) {
        return Object.prototype.hasOwnProperty.call(IMAGE_THEMES, theme);
    }

    function getBaseAssetsPath() {
        var scripts = document.getElementsByTagName("script");
        for (var i = 0; i < scripts.length; i++) {
            var src = scripts[i].getAttribute("src") || "";
            var idx = src.indexOf("theme.js");
            if (idx !== -1) {
                return src.slice(0, idx) + "assets/";
            }
        }
        return "theme/assets/";
    }

    function getImagePath(theme) {
        var prefix = IMAGE_THEMES[theme];
        if (!prefix) return null;
        if (prefix.indexOf("__custom__:") === 0) {
            return prefix.slice("__custom__:".length);
        }
        var isMobile = window.innerWidth <= 768;
        var suffix = isMobile ? "_mobile.webp" : "_desktop.webp";
        return getBaseAssetsPath() + prefix + suffix;
    }

    function updateBackgroundImage(theme, level) {
        var root = document.documentElement;
        var body = document.body;
        if (level !== "image" || !hasImage(theme)) {
            root.classList.remove("theme-has-image");
            if (body) body.classList.remove("theme-has-image");
            root.style.removeProperty("--theme-bg-image");
            return;
        }

        var path = getImagePath(theme);
        if (!path) return;

        var img = new Image();
        img.onload = function () {
            if (getTheme() !== theme || getLevel() !== "image") return;
            root.style.setProperty("--theme-bg-image", 'url("' + path + '")');
            root.classList.add("theme-has-image");
            if (body) body.classList.add("theme-has-image");
        };
        img.src = path;
    }

    function syncSelects(theme) {
        var selects = document.querySelectorAll("select#themeSelect");
        for (var i = 0; i < selects.length; i++) {
            ensureOptions(selects[i]);
            if (selects[i].value !== theme) {
                selects[i].value = theme;
            }
        }
    }

    function applyTheme(theme, options) {
        options = options || {};
        var validTheme = THEMES.indexOf(theme) !== -1 ? theme : "";
        var level = getLevel();
        var root = document.documentElement;
        var body = document.body;

        var applyDom = function () {
            for (var i = 0; i < THEMES.length; i++) {
                var t = THEMES[i];
                if (!t) continue;
                root.classList.remove(t);
                if (body) body.classList.remove(t);
            }

            if (validTheme) {
                root.classList.add(validTheme);
                if (body) body.classList.add(validTheme);
            }

            var isDark = DARK_THEMES.indexOf(validTheme) !== -1;
            root.classList.toggle("theme-dark", isDark);
            if (body) body.classList.toggle("theme-dark", isDark);

            updateBackgroundImage(validTheme, level);
            syncSelects(validTheme);
        };

        if (
            options.animate &&
            typeof document.startViewTransition === "function" &&
            !window.matchMedia("(prefers-reduced-motion: reduce)").matches
        ) {
            document.startViewTransition(applyDom);
        } else {
            applyDom();
        }

        if (options.persist) {
            try {
                localStorage.setItem(STORAGE_KEY, validTheme);
            } catch (e) {}
        }

        if (options.broadcast && channel) {
            try {
                channel.postMessage({ theme: validTheme, level: level });
            } catch (e) {}
        }

        for (var j = 0; j < listeners.length; j++) {
            try {
                listeners[j](validTheme, level);
            } catch (e) {}
        }
    }

    function ensureOptions(selectEl) {
        if (!selectEl) return;
        var existing = {};
        for (var i = 0; i < selectEl.options.length; i++) {
            existing[selectEl.options[i].value] = true;
        }
        for (var j = 0; j < THEMES.length; j++) {
            var id = THEMES[j];
            if (existing[id]) continue;
            var opt = document.createElement("option");
            opt.value = id;
            opt.textContent = THEME_LABELS[id] || id;
            selectEl.appendChild(opt);
        }
    }

    function registerCustomTheme(rawId, spec) {
        var id = sanitizeCssId(rawId);
        if (!id || !spec || typeof spec !== "object") {
            throw new Error("[NovelTheme] Invalid custom theme specification.");
        }
        if (THEMES.indexOf(id) !== -1 && !CUSTOM_THEMES[id]) {
            throw new Error(
                "[NovelTheme] Cannot overwrite built-in theme: " + id,
            );
        }

        unregisterCustomTheme(id);

        var styleEl = document.createElement("style");
        styleEl.setAttribute("data-novel-custom-theme", id);
        styleEl.textContent = buildThemeCssText(id, spec);
        (document.head || document.documentElement).appendChild(styleEl);

        THEMES.push(id);
        THEME_LABELS[id] = String(spec.label || id);
        if (spec.isDark) {
            DARK_THEMES.push(id);
        }
        if (spec.imageUrl) {
            IMAGE_THEMES[id] = "__custom__:" + String(spec.imageUrl);
        }

        CUSTOM_THEMES[id] = { styleEl: styleEl };

        var selects = document.querySelectorAll("select#themeSelect");
        for (var i = 0; i < selects.length; i++) {
            ensureOptions(selects[i]);
        }

        return function unregister() {
            unregisterCustomTheme(id);
        };
    }

    function unregisterCustomTheme(rawId) {
        var id = sanitizeCssId(rawId);
        var entry = CUSTOM_THEMES[id];
        if (!entry) return;

        if (entry.styleEl && entry.styleEl.parentNode) {
            entry.styleEl.parentNode.removeChild(entry.styleEl);
        }
        delete CUSTOM_THEMES[id];

        var idx = THEMES.indexOf(id);
        if (idx !== -1) THEMES.splice(idx, 1);
        var darkIdx = DARK_THEMES.indexOf(id);
        if (darkIdx !== -1) DARK_THEMES.splice(darkIdx, 1);
        delete THEME_LABELS[id];
        delete IMAGE_THEMES[id];
        var selects = document.querySelectorAll("select#themeSelect");
        for (var i = 0; i < selects.length; i++) {
            var opt = selects[i].querySelector('option[value="' + id + '"]');
            if (opt) opt.remove();
        }
        if (getTheme() === id) {
            applyTheme("", { persist: true, broadcast: true });
        }
    }
    if (channel) {
        channel.onmessage = function (ev) {
            if (ev && ev.data && typeof ev.data.theme === "string") {
                applyTheme(ev.data.theme, { persist: false, broadcast: false });
            }
        };
    }
    window.addEventListener("storage", function (ev) {
        if (ev.key === STORAGE_KEY || ev.key === LEVEL_STORAGE_KEY) {
            applyTheme(getTheme(), { persist: false, broadcast: false });
        }
    });
    window.addEventListener("resize", function () {
        var current = getTheme();
        if (getLevel() === "image" && hasImage(current)) {
            updateBackgroundImage(current, "image");
        }
    });
    function init() {
        var current = getTheme();
        applyTheme(current, { persist: false, broadcast: false });
        var selects = document.querySelectorAll("select#themeSelect");
        for (var i = 0; i < selects.length; i++) {
            selects[i].addEventListener("change", function (e) {
                applyTheme(e.target.value, {
                    persist: true,
                    broadcast: true,
                    animate: true,
                });
            });
        }
    }
    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", init);
    } else {
        init();
    }
    window.NovelTheme = {
        THEMES: THEMES,
        get: getTheme,
        set: function (theme) {
            applyTheme(theme, {
                persist: true,
                broadcast: true,
                animate: true,
            });
        },
        onChange: function (fn) {
            if (typeof fn === "function") listeners.push(fn);
        },
        getLevel: getLevel,
        setLevel: function (level) {
            var v = level === "image" ? "image" : "minimal";
            try {
                localStorage.setItem(LEVEL_STORAGE_KEY, v);
            } catch (e) {}
            applyTheme(getTheme(), { persist: false, broadcast: true });
        },
        hasImage: hasImage,
        registerTheme: registerCustomTheme,
        unregisterTheme: unregisterCustomTheme,
    };
})();
