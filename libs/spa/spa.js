(function () {
    "use strict";

    let ROUTES = [
        {
            path: "",
            i18n: "spa.nav.overview",
            nav: "",
            frame: null,
        },
        {
            path: "mdt",
            i18n: "spa.nav.mdt",
            nav: "mdt",
            frame: "app/mdt/library/index.html",
        },
        {
            path: "mdt/editor",
            i18n: "spa.nav.mdt.editor",
            nav: "mdt",
            frame: "app/mdt/library/editor.html",
        },
        {
            path: "mdt/reader",
            i18n: "spa.nav.mdt.reader",
            nav: "mdt",
            frame: "app/mdt/library/reader.html",
        },
        {
            path: "mdt/chapter",
            i18n: "spa.nav.mdt.chapter",
            nav: "mdt",
            frame: "app/mdt/library/chapter.html",
        },
        {
            path: "mdt/creation-tools",
            i18n: "spa.nav.creation",
            nav: "mdt/creation-tools",
            frame: "app/mdt/library/creation_tools/index.html",
        },
        {
            path: "mdt/creation-tools/configuration",
            i18n: "spa.nav.creation.config",
            nav: "mdt/creation-tools",
            frame: "app/mdt/library/creation_tools/configuration/index.html",
        },
        {
            path: "mdt/creation-tools/parser",
            i18n: "spa.nav.creation.parser",
            nav: "mdt/creation-tools",
            frame: "app/mdt/library/creation_tools/parser/index.html",
        },
        {
            path: "ereader",
            i18n: "spa.nav.ereader",
            nav: "ereader",
            frame: "app/ereader/index.html",
        },
        {
            path: "ereader/read",
            i18n: "spa.nav.ereader.read",
            nav: "ereader",
            frame: "app/ereader/ereader.html",
        },
        {
            path: "converter",
            i18n: "spa.nav.converter",
            nav: "converter",
            frame: "app/converter/index.html",
        },
        {
            path: "infoeditor",
            i18n: "spa.nav.infoeditor",
            nav: "infoeditor",
            frame: "app/infoeditor/index.html",
        },
        {
            path: "creator",
            i18n: "spa.nav.creator",
            nav: "creator",
            frame: "app/creator/index.html",
        },
        {
            path: "about",
            i18n: "spa.nav.about",
            nav: "about",
            frame: "app/about/index.html",
        },
    ];

    let ROUTE_TITLES = {
        "": "Tổng quan",
        mdt: "📚 MDT Library",
        "mdt/editor": "✏️ Chỉnh sửa truyện",
        "mdt/reader": "📖 Đọc truyện",
        "mdt/chapter": "📄 Chương",
        "mdt/creation-tools": "🛠 Công cụ tạo EPUB",
        "mdt/creation-tools/configuration": "⚙️ Cấu hình EPUB",
        "mdt/creation-tools/parser": "🧩 Trình tạo EPUB",
        ereader: "📖 EPUB Reader",
        "ereader/read": "📖 Đọc sách",
        converter: "🔁 Converter EPUB ➜ TXT",
        infoeditor: "✍️ EPUB Info Editor",
        creator: "✦ Story Studio",
        about: "ℹ️ About & Donate",
    };

    const $ = (s) => document.querySelector(s);
    const $$ = (s) => [...document.querySelectorAll(s)];

    let currentRoute = null;
    let isNavigating = false;
    let isGoingBack = false;
    let pendingEpubFile = null;
    let pendingCreatorFile = null;
    let creatorFrameReady = false;
    let ereaderFrameReady = false;
    let pendingLibraryEpubFile = null;
    const pendingExternalOpenFiles = [];
    let externalOpenInFlight = false;
    let activeExternalRequestId = null;
    let isInitializing = true;
    let isSyncingUrl = false;
    let pluginModeLocked = true;
    const PLUGIN_MODE_STORAGE_KEY = "pluginModeEnabled";
    function readPluginMode() {
        try {
            const stored = localStorage.getItem(PLUGIN_MODE_STORAGE_KEY);
            if (stored === null) {
                localStorage.setItem(PLUGIN_MODE_STORAGE_KEY, "false");
                return false;
            }
            return stored === "true";
        } catch (error) {
            console.error("[spa] Unable to read Plugin Mode setting.", error);
            return false;
        }
    }

    let pluginMode = readPluginMode();
    const routeOrigins = {};
    const pluginRouteOwners = new Map();
    function tl(key) {
        return window.t && typeof window.t === "function" ? window.t(key) : key;
    }

    function normalizePath(value) {
        let s = String(value == null ? "" : value).split("?")[0];
        if (s.charAt(0) === "#") s = s.slice(1);
        s = s.replace(/^\/+|\/+$/g, "");
        if (/^index\.html?$/i.test(s)) s = "";
        return s;
    }

    function routePathOrHome(value) {
        const clean = normalizePath(value);
        return ROUTES.some((r) => r.path === clean) ? clean : "";
    }

    function currentRoutePath() {
        const hash = String(window.location.hash || "").trim();
        if (hash && hash !== "#" && hash !== "#/") {
            let hashPath = hash.slice(1);
            try {
                hashPath = decodeURIComponent(hashPath);
            } catch (error) {}
            return routePathOrHome(hashPath);
        }
        if (hash === "#/") return "";

        let pathname = String(window.location.pathname || "/");
        if (BASE && pathname.indexOf(BASE) === 0) {
            pathname = pathname.slice(BASE.length);
        }
        try {
            pathname = decodeURIComponent(pathname);
        } catch (error) {}
        return routePathOrHome(pathname);
    }

    function urlForPath(path) {
        const p = normalizePath(path);
        return p ? `#/${p}` : "#/";
    }

    function syncUrl(path, replace) {
        try {
            const p = normalizePath(path);
            const url = urlForPath(p);
            isSyncingUrl = true;
            if (replace) {
                window.history.replaceState({ path: p }, "", url);
            } else {
                window.history.pushState({ path: p }, "", url);
            }
            return true;
        } catch (e) {
            return false;
        } finally {
            isSyncingUrl = false;
        }
    }

    function findRoute(path) {
        const clean = normalizePath(path);
        if (!clean) return ROUTES[0];
        const hit = ROUTES.find((r) => r.path === clean);
        return hit || ROUTES[0];
    }

    function routeForReload(path) {
        const route = findRoute(path);
        if (!route || !route.frame) return null;
        if (route.frame.indexOf("app/ereader/") === 0) {
            return findRoute("ereader");
        }
        return route;
    }

    function routeForFrame(href) {
        if (!href) return null;
        let best = null;
        for (const r of ROUTES) {
            if (!r.frame) continue;
            if (href.endsWith(r.frame) || href.indexOf("/" + r.frame) !== -1) {
                if (!best || r.frame.length > best.frame.length) best = r;
            }
        }
        return best;
    }

    function routeTitle(route) {
        if (!route) return "";
        const tr = tl(route.i18n);
        return tr && tr !== route.i18n
            ? tr
            : ROUTE_TITLES[route.path] || tr || "";
    }

    function setActive(navPath) {
        $$("[data-route]").forEach((el) => {
            el.classList.toggle(
                "active",
                el.getAttribute("data-route") === navPath,
            );
        });

        const dd = document.getElementById("creationDropdown");
        if (dd) {
            const isChild =
                navPath === "mdt/creation-tools" ||
                navPath === "mdt/creation-tools/parser" ||
                navPath === "mdt/creation-tools/configuration";
            dd.classList.toggle("active-child", isChild);
        }
    }

    function setCreationDropdown(open) {
        const dd = document.getElementById("creationDropdown");
        const toggle = document.getElementById("creationToggle");
        if (dd) dd.classList.toggle("open", open);
        if (toggle) {
            toggle.setAttribute("aria-expanded", open ? "true" : "false");
        }
    }

    function setBreadcrumb(text) {
        const bc = document.getElementById("breadcrumb");
        if (bc) bc.textContent = text;
    }

    function toast(msg) {
        const el = document.getElementById("toast");
        if (!el) return;
        el.textContent = msg;
        el.classList.add("show");
        clearTimeout(toast._timer);
        toast._timer = setTimeout(() => el.classList.remove("show"), 2200);
    }

    const BACK_ROUTES = {
        mdt: "",

        "mdt/editor": "mdt",
        "mdt/reader": "mdt",
        "mdt/chapter": "mdt/reader",

        "mdt/creation-tools": "mdt",
        "mdt/creation-tools/parser": "mdt/creation-tools",
        "mdt/creation-tools/configuration": "mdt/creation-tools",

        ereader: "",
        "ereader/read": "ereader",

        converter: "",
        infoeditor: "",
        creator: "",
        about: "",
    };
    function applyTopbarVisibility(route) {
        const readerView = !!(
            route &&
            route.frame &&
            route.frame.indexOf("ereader.html") !== -1
        );
        document.body.classList.toggle("topbar-hidden", readerView);

        const backTarget = !!(
            route &&
            Object.prototype.hasOwnProperty.call(BACK_ROUTES, route.path)
        );
        document.body.classList.toggle("back-hidden", !backTarget);
    }

    function goBack() {
        if (!currentRoute) {
            go("", true);
            return;
        }

        const hasRouteOrigin = Object.prototype.hasOwnProperty.call(
            routeOrigins,
            currentRoute.path,
        );
        const parent = hasRouteOrigin
            ? routeOrigins[currentRoute.path]
            : BACK_ROUTES[currentRoute.path];

        if (parent !== undefined) {
            delete routeOrigins[currentRoute.path];
            isGoingBack = true;
            go(parent, true, true);
            isGoingBack = false;
            return;
        }

        history.back();
    }

    function applyShellI18n() {
        if (window.applyI18n) window.applyI18n();
        if (window.syncLangSelect) {
            const lang =
                localStorage.getItem("lang") ||
                localStorage.getItem("language") ||
                "en-us";
            window.syncLangSelect(lang);
        }
        updatePluginModeButton();
    }

    function updatePluginModeButton() {
        const button = document.getElementById("pluginModeToggle");
        if (!button) return;
        const isHome = !!currentRoute && currentRoute.path === "";
        button.hidden = !isHome || pluginModeLocked || pluginMode;
        const dialog = document.getElementById("pluginSafetyDialog");
        if (!isHome && dialog?.open) dialog.close();
        button.setAttribute("aria-pressed", pluginMode ? "true" : "false");
        button.textContent = tl(
            pluginMode ? "spa.plugin.enabled" : "spa.plugin.mode",
        );
    }

    function setPluginModeLocked(locked) {
        pluginModeLocked = !!locked;
        if (pluginModeLocked && pluginMode) {
            pluginMode = false;
            try {
                localStorage.setItem(PLUGIN_MODE_STORAGE_KEY, "false");
            } catch (error) {
                console.error(
                    "[spa] Unable to save Plugin Mode setting.",
                    error,
                );
            }
        }
        if (currentRoute && !currentRoute.frame) renderHome();
        updatePluginModeButton();
    }

    function postPluginModeState(frame) {
        if (!frame || !frame.contentWindow) return;
        frame.contentWindow.postMessage(
            { action: "plugin-mode-state", enabled: pluginMode },
            "*",
        );
    }

    var PIN_ICON_OFF =
        '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 17v5"/><path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V6h1a2 2 0 0 0 0-4H8a2 2 0 0 0 0 4h1z"/></svg>';
    var PIN_ICON_ON =
        '<svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 17v5"/><path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V6h1a2 2 0 0 0 0-4H8a2 2 0 0 0 0 4h1z"/></svg>';

    function isPinned() {
        return document.body.classList.contains("sidebar-pinned");
    }

    function updatePinButton() {
        const pin = document.getElementById("pinSidebar");
        if (!pin) return;
        pin.classList.toggle("pinned", isPinned());
        pin.title = isPinned() ? tl("spa.pin.unpin") : tl("spa.pin.title");
        pin.innerHTML = isPinned() ? PIN_ICON_ON : PIN_ICON_OFF;
    }

    function setPinned(on) {
        try {
            localStorage.setItem("spa_sidebar_pinned", on ? "1" : "0");
        } catch (e) {}
        document.body.classList.toggle("sidebar-pinned", on);
        updatePinButton();

        openSidebar(on);
    }

    function openSidebar(open) {
        const sb = document.querySelector(".sidebar");
        const bk = document.getElementById("sidebarBackdrop");
        if (sb) sb.classList.toggle("open", open);
        if (bk) bk.classList.toggle("show", open);
    }

    function initSidebar() {
        const menu = document.getElementById("mobileMenu");
        const pin = document.getElementById("pinSidebar");
        const bk = document.getElementById("sidebarBackdrop");

        let saved = false;
        try {
            saved = localStorage.getItem("spa_sidebar_pinned") === "1";
        } catch (e) {}
        setPinned(saved);

        if (menu) {
            menu.addEventListener("click", (e) => {
                e.stopPropagation();
                const sb = document.querySelector(".sidebar");
                const open = sb ? sb.classList.contains("open") : false;
                openSidebar(!open);
            });
        }

        if (pin) {
            pin.addEventListener("click", (e) => {
                e.stopPropagation();
                setPinned(!isPinned());
            });
        }

        if (bk) {
            bk.addEventListener("click", () => openSidebar(false));
        }

        document.addEventListener("click", (e) => {
            const sb = document.querySelector(".sidebar");
            if (
                sb &&
                sb.classList.contains("open") &&
                !sb.contains(e.target) &&
                e.target.id !== "mobileMenu"
            ) {
                openSidebar(false);
            }

            const dd = document.getElementById("creationDropdown");
            if (dd && dd.classList.contains("open") && !dd.contains(e.target)) {
                setCreationDropdown(false);
            }
        });
    }

    function homeCard(hash, icon, nameKey, descKey, nameFb, descFb) {
        return (
            '<button type="button" class="home-card" data-go="' +
            hash +
            '">' +
            '<span class="hc-icon">' +
            icon +
            "</span>" +
            '<span class="hc-body"><span class="hc-name" data-i18n="' +
            nameKey +
            '">' +
            nameFb +
            "</span>" +
            '<span class="hc-desc" data-i18n="' +
            descKey +
            '">' +
            descFb +
            "</span></span></button>"
        );
    }

    function renderPluginHomeCards() {
        let html = "";
        for (const route of ROUTES) {
            if (!route.path.startsWith("plugin/")) continue;
            if (!route.frame) continue;
            const parts = route.path.split("/");
            const slug = parts.slice(2).join("/") || "";
            const title = route.title || slug || "Plugin";
            html += homeCard(
                route.path,
                "🔌",
                route.i18n || "",
                route.desc || "",
                title,
                title,
            );
        }
        return html;
    }

    async function loadPluginRoutes(pluginId, installedFiles = []) {
        if (!/^[a-z0-9_]+$/.test(pluginId) || !Array.isArray(installedFiles)) {
            throw new TypeError("Invalid plugin route source.");
        }
        const routeFile = `addons/routes/${pluginId}/route.js`;
        if (!installedFiles.includes(routeFile)) return [];
        try {
            const module = await import(`../../${routeFile}`);
            if (!module || typeof module.register !== "function") {
                throw new TypeError(
                    `Plugin "${pluginId}" route.js must export register(api).`,
                );
            }
            let registeredPaths = [];
            const api = {
                register: (routes) => {
                    if (registeredPaths.length) {
                        throw new Error(
                            `Plugin "${pluginId}" called api.register() more than once.`,
                        );
                    }
                    registeredPaths = registerPluginRoutes(
                        pluginId,
                        routes,
                        installedFiles,
                    );
                    return [...registeredPaths];
                },
            };
            await module.register(api);
            if (!registeredPaths.length) {
                throw new Error(
                    `Plugin "${pluginId}" route.js did not register any routes.`,
                );
            }
            if (currentRoute && !currentRoute.frame) renderHome();
            return registeredPaths;
        } catch (error) {
            console.warn(
                `[spa] Failed to load routes for plugin "${pluginId}":`,
                error,
            );
            throw error;
        }
    }

    function renderHome() {
        const box = document.getElementById("homeView");
        if (!box) return;
        box.innerHTML =
            '<div class="page-head"><div>' +
            '<h1 data-i18n="spa.home.title">⚡ Novel Tools</h1>' +
            '<p class="muted" data-i18n="spa.home.subtitle">Bộ công cụ tiểu thuyết — chọn một công cụ để bắt đầu.</p>' +
            "</div></div>" +
            '<div class="home-grid" id="home-grid">' +
            homeCard(
                "mdt",
                "📚",
                "spa.nav.mdt",
                "spa.home.desc.mdt",
                "MDT Library",
                "Thư viện & đọc truyện MDT (TXT)",
            ) +
            homeCard(
                "ereader",
                "📖",
                "spa.nav.ereader",
                "spa.home.desc.ereader",
                "EPUB Reader",
                "Quản lý & đọc sách EPUB cục bộ",
            ) +
            homeCard(
                "converter",
                "🔁",
                "spa.nav.converter",
                "spa.home.desc.converter",
                "Converter EPUB ➜ TXT",
                "Chuyển EPUB sang TXT nhiều kiểu",
            ) +
            homeCard(
                "infoeditor",
                "✍️",
                "spa.nav.infoeditor",
                "spa.home.desc.infoeditor",
                "EPUB Info Editor",
                "Sửa metadata hàng loạt cho EPUB",
            ) +
            homeCard(
                "creator",
                "✦",
                "spa.nav.creator",
                "spa.home.desc.creator",
                "Story Studio",
                "Tạo & quản lý truyện (SPA)",
            ) +
            homeCard(
                "mdt/creation-tools",
                "🛠",
                "spa.nav.creation",
                "spa.home.desc.creation",
                "Công cụ tạo EPUB",
                "Cấu hình & sinh file EPUB từ MDT",
            ) +
            homeCard(
                "about",
                "ℹ️",
                "spa.nav.about",
                "spa.home.desc.about",
                "About & Donate",
                "Thông tin dự án và cách ủng hộ",
            ) +
            renderPluginHomeCards() +
            '</div><hr><div id="plugin-zone" hidden>' +
            '<div class="plugin-grid"></div>' +
            '<button type="button" class="plugin-folder" data-plugin-action="select-folder" data-i18n="spa.plugin.selectFolder" hidden>Choose Plugin Folder</button>' +
            '<button type="button" class="add-plugin" data-i18n="spa.plugin.add">Add Plugin</button>' +
            "</div>";
        const pluginZone = document.getElementById("plugin-zone");
        if (pluginZone) pluginZone.hidden = pluginModeLocked || !pluginMode;
        applyShellI18n();
        window.dispatchEvent(new Event("plugin-home-render"));
    }

    function enablePluginMode() {
        if (
            pluginModeLocked ||
            pluginMode ||
            !currentRoute ||
            currentRoute.path !== ""
        ) {
            return;
        }
        try {
            localStorage.setItem(PLUGIN_MODE_STORAGE_KEY, "true");
        } catch (error) {
            console.error("[spa] Unable to save Plugin Mode setting.", error);
            toast(`${tl("spa.plugin.mode")}: ${error.message}`);
            return;
        }
        pluginMode = true;
        if (currentRoute && !currentRoute.frame) renderHome();
        updatePluginModeButton();
        window.dispatchEvent(new Event("plugin-mode-enabled"));
        postPluginModeState(document.getElementById("toolFrame"));
    }

    function registerPluginRoutes(pluginId, routes, installedFiles = []) {
        if (!/^[a-z0-9_]+$/.test(pluginId) || !Array.isArray(routes)) {
            throw new TypeError("Invalid plugin route registration.");
        }
        const files = new Set(installedFiles);
        const requireFileOwnership = installedFiles.length > 0;
        const pending = [];
        for (const route of routes) {
            if (
                !route ||
                typeof route !== "object" ||
                typeof route.path !== "string"
            ) {
                throw new TypeError(
                    `Plugin "${pluginId}" has an invalid route.`,
                );
            }
            const slug = route.path.replace(/^\/+|\/+$/g, "");
            if (
                !slug ||
                slug.length > 100 ||
                !/^[a-z0-9][a-z0-9/_-]*$/.test(slug) ||
                slug.split("/").some((part) => part === "." || part === "..")
            ) {
                throw new TypeError(
                    `Plugin "${pluginId}" has an unsafe route path.`,
                );
            }
            const path = `plugin/${pluginId}/${slug}`;
            const frame = typeof route.frame === "string" ? route.frame : "";
            if (
                !frame.startsWith("addons/") ||
                !/\.html?$/i.test(frame) ||
                frame.includes("\\") ||
                frame
                    .split("/")
                    .some((part) => part === "." || part === "..") ||
                (requireFileOwnership && !files.has(frame))
            ) {
                throw new TypeError(
                    `Plugin "${pluginId}" route "${path}" targets a file it does not own.`,
                );
            }
            const title =
                typeof route.title === "string"
                    ? route.title.trim().slice(0, 120)
                    : "";
            const nav =
                typeof route.nav === "string" && route.nav.trim()
                    ? route.nav.trim().slice(0, 100)
                    : `plugin/${pluginId}`;
            if (
                !/^[a-zA-Z0-9][a-zA-Z0-9/_-]*$/.test(nav) ||
                nav.split("/").some((part) => part === "." || part === "..")
            ) {
                throw new TypeError(
                    `Plugin "${pluginId}" route "${path}" has an invalid nav group.`,
                );
            }
            const routeI18n =
                typeof route.i18n === "string" ? route.i18n.trim() : "";
            if (!title && !routeI18n) {
                throw new TypeError(
                    `Plugin "${pluginId}" route "${path}" must provide a title or translation key.`,
                );
            }
            const existing = ROUTES.find((item) => item.path === path);
            if (existing) {
                const owner = pluginRouteOwners.get(path) || "core";
                throw new Error(
                    `Route conflict "${path}": plugin "${pluginId}" conflicts with "${owner}".`,
                );
            }
            if (pending.some((item) => item.path === path)) {
                throw new Error(
                    `Plugin "${pluginId}" declares route "${path}" more than once.`,
                );
            }
            pending.push({
                path,
                i18n: routeI18n
                    ? routeI18n.startsWith(`plugin.${pluginId}.`)
                        ? routeI18n
                        : `plugin.${pluginId}.${routeI18n}`
                    : "",
                nav,
                frame,
                title,
                desc:
                    typeof route.desc === "string"
                        ? route.desc.trim().slice(0, 240)
                        : "",
            });
        }
        for (const route of pending) {
            ROUTES.push(route);
            pluginRouteOwners.set(route.path, pluginId);
            if (route.title) ROUTE_TITLES[route.path] = route.title;
        }
        return pending.map((route) => route.path);
    }

    function unregisterPluginRoutes(pluginId) {
        const removed = new Set();
        ROUTES = ROUTES.filter((route) => {
            if (pluginRouteOwners.get(route.path) !== pluginId) return true;
            removed.add(route.path);
            pluginRouteOwners.delete(route.path);
            delete ROUTE_TITLES[route.path];
            return false;
        });
        if (currentRoute && removed.has(currentRoute.path)) {
            go("", true);
        } else if (currentRoute && !currentRoute.frame && removed.size) {
            renderHome();
        }
    }

    function navigatePluginRoute(pluginId, routePath) {
        const path = `plugin/${pluginId}/${normalizePath(routePath)}`;
        if (pluginRouteOwners.get(path) !== pluginId) {
            throw new RangeError(
                `Plugin "${pluginId}" does not own route "${path}".`,
            );
        }
        go(path, true);
    }

    function frameCurrentLoaded(route) {
        const f = document.getElementById("toolFrame");
        if (!f) return false;
        try {
            const href = f.contentWindow && f.contentWindow.location.href;
            return !!href && href.indexOf(route.frame) !== -1;
        } catch (e) {
            return false;
        }
    }

    function deliverPendingEpubFile() {
        const readerRoute = findRoute("ereader/read");
        const frame = document.getElementById("toolFrame");
        if (!pendingEpubFile || !frameCurrentLoaded(readerRoute) || !frame) {
            return;
        }

        frame.contentWindow.postMessage(
            { action: "open-epub-file", file: pendingEpubFile },
            "*",
        );
        pendingEpubFile = null;
    }

    function deliverPendingCreatorFile() {
        const creatorRoute = findRoute("creator");
        const frame = document.getElementById("toolFrame");
        if (
            !pendingCreatorFile ||
            !creatorFrameReady ||
            !frameCurrentLoaded(creatorRoute) ||
            !frame
        ) {
            return;
        }
        try {
            frame.contentWindow.postMessage(
                {
                    action: "import-creator-file",
                    file: pendingCreatorFile,
                    requestId: pendingCreatorFile.externalRequestId || null,
                },
                "*",
            );
            const requestId = pendingCreatorFile.externalRequestId;
            pendingCreatorFile = null;
            if (requestId && pendingExternalOpenFiles[0]?.requestId === requestId) {
                pendingExternalOpenFiles.shift();
            }
            return true;
        } catch (error) {
            console.error("[spa] Could not send Creator file to iframe:", error);
            return false;
        }
    }

    function deliverPendingLibraryEpubFile() {
        const libraryRoute = findRoute("ereader");
        const frame = document.getElementById("toolFrame");
        if (
            !pendingLibraryEpubFile ||
            !ereaderFrameReady ||
            !frameCurrentLoaded(libraryRoute) ||
            !frame
        ) {
            return;
        }
        try {
            frame.contentWindow.postMessage(
                {
                    action: "import-epub-file",
                    file: pendingLibraryEpubFile,
                    path: pendingLibraryEpubFile.sourcePath || "",
                    requestId: pendingLibraryEpubFile.externalRequestId || null,
                },
                "*",
            );
            const requestId = pendingLibraryEpubFile.externalRequestId;
            pendingLibraryEpubFile = null;
            if (requestId && pendingExternalOpenFiles[0]?.requestId === requestId) {
                pendingExternalOpenFiles.shift();
            }
            return true;
        } catch (error) {
            console.error("[spa] Could not send EPUB file to iframe:", error);
            return false;
        }
    }

    function openCreatorFile(file) {
        if (!(file instanceof File)) throw new TypeError("A Creator file is required.");
        pendingCreatorFile = file;
        go("creator", true);
        deliverPendingCreatorFile();
    }

    function importEpubFile(file) {
        if (!(file instanceof File)) throw new TypeError("An EPUB File is required.");
        pendingLibraryEpubFile = file;
        go("ereader", true);
        deliverPendingLibraryEpubFile();
    }

    async function processPendingExternalOpen() {
        if (isInitializing || externalOpenInFlight || !pendingExternalOpenFiles.length) {
            return;
        }

        const request = pendingExternalOpenFiles[0];
        const isCreator = request.extension === ".creator";
        const targetRoute = findRoute(isCreator ? "creator" : "ereader");
        const frameReady = isCreator ? creatorFrameReady : ereaderFrameReady;

        if (currentRoute?.path !== targetRoute.path) {
            go(targetRoute.path, true);
            return;
        }
        if (!frameReady || !frameCurrentLoaded(targetRoute)) return;

        externalOpenInFlight = true;
        activeExternalRequestId = request.requestId;

        try {
            if (!request.file) {
                if (!window.api?.files?.readOpenFile) {
                    throw new Error("Electron file access is unavailable.");
                }

                const payload = await window.api.files.readOpenFile(request.path);
                const mimeType = isCreator
                    ? "application/zip"
                    : "application/epub+zip";
                request.file = new File(
                    [payload.bytes],
                    payload.name || request.name,
                    { type: mimeType },
                );
                request.file.sourcePath = payload.path || request.path;
                request.file.externalRequestId = request.requestId;
            }

            const stillOnTarget =
                currentRoute?.path === targetRoute.path &&
                (isCreator ? creatorFrameReady : ereaderFrameReady) &&
                frameCurrentLoaded(targetRoute);
            if (!stillOnTarget) {
                externalOpenInFlight = false;
                go(targetRoute.path, true);
                return;
            }

            if (isCreator) {
                pendingCreatorFile = request.file;
                if (!deliverPendingCreatorFile()) {
                    externalOpenInFlight = false;
                    return;
                }
            } else {
                pendingLibraryEpubFile = request.file;
                if (!deliverPendingLibraryEpubFile()) {
                    externalOpenInFlight = false;
                    return;
                }
            }

        } catch (error) {
            console.error("[spa] Could not load external file into RAM:", error);
            toast(error.message || "Could not load file.");
            externalOpenInFlight = false;
            activeExternalRequestId = null;
        }
    }

    function queueExternalOpen(payload) {
        const extension = String(payload?.extension || "").toLowerCase();
        if (
            !payload ||
            typeof payload.path !== "string" ||
            typeof payload.name !== "string" ||
            ![".creator", ".epub"].includes(extension)
        ) {
            return;
        }

        const normalizedFilePath = payload.path.toLowerCase();
        if (
            pendingExternalOpenFiles.some(
                (request) => request.path.toLowerCase() === normalizedFilePath,
            )
        ) {
            return;
        }

        pendingExternalOpenFiles.push({
            path: payload.path,
            name: payload.name,
            extension,
            requestId: String(Date.now()) + "-" + String(pendingExternalOpenFiles.length),
            file: null,
        });
        if (!isInitializing) processPendingExternalOpen();
    }

    async function openEpubFile(file, path) {
        let epubFile = file;
        let epubPath = path;

        // Handle case where file might not be a proper File instance
        if (!(epubFile instanceof File)) {
            // Try to convert to File if possible
            // Handle cases where file might be a FileSystemFileHandle, blob, or other type
            if (epubFile && epubFile.file) {
                // It's an object with a 'file' property (e.g., from file handle)
                epubFile = epubFile.file;
            }
            if (!(epubFile instanceof File)) {
                // Try to create a File from blob or other readable
                try {
                    if (epubFile instanceof Blob) {
                        // Guess name from last part of path or use default
                        const name = epubFile.name || "book.epub";
                        epubFile = new File([epubFile], name, {
                            type: epubFile.type || "application/epub+zip",
                        });
                    } else if (
                        typeof epubFile === "string" ||
                        typeof epubFile === "undefined"
                    ) {
                        throw new TypeError("An EPUB File is required.");
                    }
                } catch (e) {
                    throw new TypeError("An EPUB File is required.");
                }
            }
        }

        // If sourcePath is provided, use direct file access instead of pendingEpubFile
        if (epubPath && typeof epubPath === "string") {
            // Use direct file system access via localFileAccess
            try {
                const readReference = await localFileAccess.read({
                    fileHandle: undefined,
                    sourcePath: epubPath,
                    mimeType: "application/epub+zip",
                });
                // Read the file content and create a File object
                const arrayBuffer = await readReference.arrayBuffer();
                epubFile = new File(
                    [arrayBuffer],
                    epubPath.split("/").pop() || "book.epub",
                    {
                        type: "application/epub+zip",
                    },
                );
            } catch (readError) {
                console.warn(
                    "Direct file read failed, falling back to pendingEpubFile:",
                    readError,
                );
                // Fall back to the original pendingEpubFile behavior
                epubPath = null;
            }
        }

        pendingEpubFile = epubFile;
        go("ereader/read", true);
        deliverPendingEpubFile();
    }

    const BASE = (function () {
        const p = location.pathname;
        const m = p.match(/^(.*\/)index\.html?$/i);
        if (m) return m[1];

        let best = null;
        const lookup = p.replace(/\/+$/, "") || "/";
        for (const r of ROUTES) {
            if (!r.path) continue;
            if (lookup === r.path || lookup.endsWith("/" + r.path)) {
                if (!best || r.path.length > best.length) best = r.path;
            }
        }
        if (best) {
            let base = lookup.slice(0, lookup.length - best.length);
            if (!base.endsWith("/")) base += "/";
            return base;
        }

        return p.substring(0, p.lastIndexOf("/") + 1) || "/";
    })();

    function playViewTransition(isBack) {
        const content = document.getElementById("content");
        if (!content) return;
        content.classList.remove(
            "spa-view-enter-forward",
            "spa-view-enter-back",
        );
        void content.offsetWidth;
        content.classList.add(
            isBack ? "spa-view-enter-back" : "spa-view-enter-forward",
        );
        clearTimeout(playViewTransition._timer);
        playViewTransition._timer = setTimeout(() => {
            content.classList.remove(
                "spa-view-enter-forward",
                "spa-view-enter-back",
            );
        }, 320);
    }

    function showFrame(route, isBack) {
        const frame = document.getElementById("toolFrame");
        const content = document.getElementById("content");
        const home = document.getElementById("homeView");
        if (!frame || !content) return;

        content.classList.add("view-frame");
        if (home) home.hidden = true;
        frame.hidden = false;

        currentRoute = route;
        updatePluginModeButton();

        if (!frameCurrentLoaded(route)) {
            isNavigating = true;
            if (route.path === "creator") creatorFrameReady = false;
            if (route.path === "ereader") ereaderFrameReady = false;

            const cleanFrame = route.frame.replace(/^\/+/, "");
            frame.src = BASE + cleanFrame;
        }

        document.title = routeTitle(route) + " — Novel Tools";
        setBreadcrumb(routeTitle(route));
        setActive(route.nav);
        applyTopbarVisibility(route);
        updatePinButton();
        playViewTransition(isBack);
    }

    function showHome(isBack) {
        const frame = document.getElementById("toolFrame");
        const content = document.getElementById("content");
        const home = document.getElementById("homeView");
        if (!frame || !content) return;

        content.classList.remove("view-frame");
        frame.hidden = true;
        if (home) {
            home.hidden = false;
            renderHome();
        }

        const homeRoute = ROUTES[0];
        document.title = routeTitle(homeRoute) + " — Novel Tools";
        currentRoute = homeRoute;
        setBreadcrumb(routeTitle(homeRoute));
        setActive(homeRoute.nav);
        applyTopbarVisibility(homeRoute);
        applyShellI18n();
        updatePinButton();
        playViewTransition(isBack);
    }

    function renderRoute(route, isBack) {
        if (route.frame) showFrame(route, !!isBack);
        else showHome(!!isBack);
        openSidebar(false);
        setCreationDropdown(false);
    }

    function go(path, updateHistory, isBack) {
        const route = findRoute(path);
        if (!route) return;
        if (!isGoingBack && currentRoute && currentRoute.path !== route.path) {
            routeOrigins[route.path] = currentRoute.path;
        }
        if (route.frame) showFrame(route, !!isBack);
        else showHome(!!isBack);
        if (updateHistory && currentRoutePath() !== route.path) {
            syncUrl(route.path, false);
        }
    }

    function onLangChanged() {
        applyShellI18n();
        if (currentRoute) {
            setBreadcrumb(routeTitle(currentRoute));
            document.title = routeTitle(currentRoute) + " — Novel Tools";
            setActive(currentRoute.nav);
        }
        if (currentRoute && !currentRoute.frame) renderHome();
        updatePinButton();
    }

    async function init() {
        const frame = document.getElementById("toolFrame");

        if (window.api?.files?.onOpenFile) {
            window.api.files.onOpenFile((payload) => {
                queueExternalOpen(payload);
            });
        }

        $$("[data-route]").forEach((el) => {
            el.addEventListener("click", (e) => {
                e.preventDefault();
                e.stopPropagation();
                go(el.getAttribute("data-route"), true);
            });
        });

        const brand = document.getElementById("brand");
        if (brand) {
            brand.addEventListener("click", () => go("", true));
        }

        const backBtn = document.getElementById("backBtn");
        if (backBtn) {
            backBtn.addEventListener("click", goBack);
        }

        const pluginModeButton = document.getElementById("pluginModeToggle");
        if (pluginModeButton) {
            pluginModeButton.addEventListener("click", () => {
                if (pluginMode || !currentRoute || currentRoute.path !== "") {
                    return;
                }
                const dialog = document.getElementById("pluginSafetyDialog");
                const acknowledge = document.getElementById(
                    "pluginSafetyAcknowledge",
                );
                const confirmButton = document.getElementById(
                    "pluginSafetyConfirm",
                );
                const cancelButton =
                    document.getElementById("pluginSafetyCancel");
                if (
                    !dialog ||
                    typeof dialog.showModal !== "function" ||
                    !acknowledge ||
                    !confirmButton ||
                    !cancelButton
                ) {
                    if (window.confirm(tl("spa.plugin.warningBody"))) {
                        enablePluginMode();
                    }
                    return;
                }
                acknowledge.checked = false;
                confirmButton.disabled = true;
                dialog.showModal();
            });
        }

        const safetyDialog = document.getElementById("pluginSafetyDialog");
        if (safetyDialog) {
            const acknowledge = document.getElementById(
                "pluginSafetyAcknowledge",
            );
            const confirmButton = document.getElementById(
                "pluginSafetyConfirm",
            );
            const cancelButton = document.getElementById("pluginSafetyCancel");
            acknowledge.addEventListener("change", () => {
                confirmButton.disabled = !acknowledge.checked;
            });
            confirmButton.addEventListener("click", () => {
                if (acknowledge.checked) safetyDialog.close("enable");
            });
            cancelButton.addEventListener("click", () => safetyDialog.close());
            safetyDialog.addEventListener("close", () => {
                if (safetyDialog.returnValue === "enable") enablePluginMode();
            });
        }

        const creationToggle = document.getElementById("creationToggle");
        if (creationToggle) {
            creationToggle.addEventListener("click", (e) => {
                e.preventDefault();
                e.stopPropagation();
                const dd = document.getElementById("creationDropdown");
                setCreationDropdown(!(dd && dd.classList.contains("open")));
            });
        }

        initSidebar();

        const home = document.getElementById("homeView");
        if (home) {
            home.addEventListener("click", (e) => {
                const card = e.target.closest(".home-card");
                if (card && card.getAttribute("data-go")) {
                    go(card.getAttribute("data-go"), true);
                }
            });
        }

        if (frame) {
            frame.addEventListener("load", () => {
                postPluginModeState(frame);
                if (isNavigating) {
                    isNavigating = false;
                    deliverPendingEpubFile();
                    deliverPendingCreatorFile();
                    deliverPendingLibraryEpubFile();
                    processPendingExternalOpen();
                    return;
                }

                try {
                    const href =
                        frame.contentWindow &&
                        frame.contentWindow.location.href;
                    if (!href || href === "about:blank") return;

                    const r = routeForFrame(href);
                    if (r && (!currentRoute || currentRoute.path !== r.path)) {
                        if (!isGoingBack && currentRoute) {
                            routeOrigins[r.path] = currentRoute.path;
                        }
                        currentRoute = r;
                        updatePluginModeButton();
                        document.title = routeTitle(r) + " — Novel Tools";
                        setBreadcrumb(routeTitle(r));
                        setActive(r.nav);
                        syncUrl(r.path, true);
                    }

                    if (r) applyTopbarVisibility(r);
                    deliverPendingEpubFile();
                    deliverPendingCreatorFile();
                    deliverPendingLibraryEpubFile();
                    processPendingExternalOpen();
                } catch (e) {}
            });
        }

        window.addEventListener("popstate", () => {
            if (isSyncingUrl) return;
            renderRoute(findRoute(currentRoutePath()), true);
        });
        window.addEventListener("hashchange", () => {
            if (isSyncingUrl) return;
            renderRoute(findRoute(currentRoutePath()), true);
        });

        window.addEventListener("message", (e) => {
            if (
                e.source === frame?.contentWindow &&
                e.data?.action === "creator-ready"
            ) {
                creatorFrameReady = true;
                if (
                    pendingExternalOpenFiles[0]?.extension === ".creator" &&
                    currentRoute?.path !== "creator"
                ) {
                    go("creator", true);
                }
                deliverPendingCreatorFile();
                processPendingExternalOpen();
                return;
            }
            if (
                e.source === frame?.contentWindow &&
                e.data?.action === "ereader-ready"
            ) {
                ereaderFrameReady = true;
                if (
                    pendingExternalOpenFiles[0]?.extension === ".epub" &&
                    currentRoute?.path !== "ereader"
                ) {
                    go("ereader", true);
                }
                deliverPendingLibraryEpubFile();
                processPendingExternalOpen();
                return;
            }
            if (
                e.source === frame?.contentWindow &&
                e.data?.action === "external-file-complete" &&
                e.data.requestId === activeExternalRequestId
            ) {
                externalOpenInFlight = false;
                activeExternalRequestId = null;
                processPendingExternalOpen();
                return;
            }
            if (
                e.source === frame?.contentWindow &&
                e.data &&
                e.data.action === "plugin-mode-status-request"
            ) {
                postPluginModeState(frame);
                return;
            }
            if (e.data && e.data.action === "close_editor_iframe") {
                go("infoeditor", true);
            }
        });

        if (window.onI18nChange) {
            window.onI18nChange(onLangChanged);
        }

        window.spaTool = {
            go,
            back: goBack,
            openEpubFile,
            openCreatorFile,
            importEpubFile,
            toast,
            isPluginModeEnabled: () => pluginMode,
            setPluginModeLocked,
            registerPluginRoutes,
            unregisterPluginRoutes,
            navigatePluginRoute,
            loadPluginRoutes,
        };

        if (window.api?.files?.consumeOpenFiles) {
            try {
                const startupFiles = await window.api.files.consumeOpenFiles();
                if (Array.isArray(startupFiles)) {
                    startupFiles.forEach(queueExternalOpen);
                }
            } catch (error) {
                console.error(
                    "[spa] Could not consume startup files from Electron:",
                    error,
                );
            }
        }

        const reloadRoute = routeForReload(currentRoutePath());
        const externalRoute =
            pendingExternalOpenFiles[0]?.extension === ".creator"
                ? findRoute("creator")
                : pendingExternalOpenFiles[0]?.extension === ".epub"
                  ? findRoute("ereader")
                  : null;
        go(
            externalRoute
                ? externalRoute.path
                : reloadRoute
                  ? reloadRoute.path
                  : "",
            false,
        );
        if (currentRoute) syncUrl(currentRoute.path, true);
        applyShellI18n();
        isInitializing = false;
        processPendingExternalOpen();
    }

    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", init);
    } else {
        init();
    }
})();
