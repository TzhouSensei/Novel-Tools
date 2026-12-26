(function (global) {
    "use strict";

    const kit = global.OverrideKit;
    if (!kit || typeof kit.__claimBridgeController !== "function") {
        throw new Error("[override.bridge] Load override.js before override.bridge.js");
    }

    const getController = kit.__claimBridgeController();

    const inactiveSession = Object.freeze({
        loaded: false,
        moduleUrl: "",
        unload: async () => {},
        reload: async () => inactiveSession,
    });

    function createScopedContext(baseContext, disposers, isUnlocked) {
        return Object.freeze({
            ...baseContext,
            override(target, implementation, options) {
                if (!isUnlocked()) {
                    throw new Error("Plugin Mode is locked. Cannot apply overrides.");
                }
                const controller = getController(target);
                if (!controller) {
                    throw new TypeError("Target function is not overrideable.");
                }
                const remove = controller.override(implementation, options);
                disposers.push(remove);
                return remove;
            },
            onDispose(cleanupFn) {
                if (typeof cleanupFn === "function") {
                    disposers.push(cleanupFn);
                }
            },
        });
    }

    function loadClassicScript(url) {
        return new Promise((resolve, reject) => {
            let registeredSetup = null;
            global.defineOverridePlugin = function (setupFn) {
                registeredSetup = setupFn;
            };

            const script = document.createElement("script");
            script.src = url;
            script.async = true;

            script.onload = () => {
                delete global.defineOverridePlugin;
                script.remove();
                resolve(registeredSetup);
            };
            script.onerror = () => {
                delete global.defineOverridePlugin;
                script.remove();
                reject(new Error(`Failed to load plugin: ${url}`));
            };

            document.head.appendChild(script);
        });
    }

    function createPluginBridge(baseContext = {}) {
        const activeSessions = new Map();
        let unlocked = false; 

        async function loadModule(moduleUrl, bustCache = false) {
            if (!unlocked) {
                throw new Error("Plugin Mode is currently locked.");
            }

            const normalizedUrl = String(moduleUrl || "").trim();
            if (!normalizedUrl) return inactiveSession;

            if (activeSessions.has(normalizedUrl)) {
                await activeSessions.get(normalizedUrl).unload();
            }

            const disposers = [];
            const scopedContext = createScopedContext(
                baseContext,
                disposers,
                () => unlocked,
            );

            const targetUrl = bustCache
                ? `${normalizedUrl}${normalizedUrl.includes("?") ? "&" : "?"}t=${Date.now()}`
                : normalizedUrl;

            let setupFn = await loadClassicScript(targetUrl);
            if (typeof setupFn !== "function") {
                const mod = await import(targetUrl);
                setupFn = mod.setup || mod.default;
            }

            if (typeof setupFn === "function") {
                const teardownFn = await setupFn(scopedContext);
                if (typeof teardownFn === "function") {
                    disposers.push(teardownFn);
                }
            }

            let isLoaded = true;
            const session = Object.freeze({
                loaded: true,
                moduleUrl: normalizedUrl,
                async unload() {
                    if (!isLoaded) return;
                    isLoaded = false;
                    activeSessions.delete(normalizedUrl);
                    while (disposers.length > 0) {
                        const dispose = disposers.pop();
                        try {
                            await dispose();
                        } catch (err) {
                            console.error(`[override.bridge] Unload error:`, err);
                        }
                    }
                },
                async reload() {
                    await session.unload();
                    return loadModule(normalizedUrl, true);
                },
            });

            activeSessions.set(normalizedUrl, session);
            return session;
        }

        async function disconnectAll() {
            const sessions = Array.from(activeSessions.values());
            for (const session of sessions) {
                await session.unload();
            }
        }

        return Object.freeze({
            unlock() {
                unlocked = true;
            },
            async lock() {
                unlocked = false;
                await disconnectAll(); 
            },
            isUnlocked: () => unlocked,
            connect: (moduleUrl) => loadModule(moduleUrl, false),
            disconnectAll,
        });
    }

    global.OverrideBridge = Object.freeze({
        createPluginBridge,
    });
})(typeof window !== "undefined" ? window : globalThis);
