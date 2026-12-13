(function () {
    "use strict";

    const activePlugins = new Map();
    let pluginModeEnabled = false;
    let startupPromise = null;
    let webPluginStore = false;
    let lockCheckError = null;
    const stateLabels = {
        INSTALLED: "Installed",
        DISABLED: "Disabled",
        ENABLED: "Enabled",
        LOADING: "Loading",
        LOADED: "Loaded",
        ACTIVE: "Active",
        NETWORK_UNAVAILABLE: "Network unavailable",
        ERROR: "Error",
        INCOMPATIBLE: "Incompatible",
    };
    const CORE_ROUTES = new Set([
        "",
        "about",
        "creator",
        "converter",
        "ereader",
        "ereader/read",
        "infoeditor",
        "mdt",
        "mdt/chapter",
        "mdt/creation-tools",
        "mdt/creation-tools/configuration",
        "mdt/creation-tools/parser",
        "mdt/editor",
        "mdt/reader",
    ]);
    const MAX_NETWORK_RESPONSE_BYTES = 128 * 1024;
    const NETWORK_TIMEOUT_MS = 8000;
    const NETWORK_RETRY_DELAYS_MS = [500, 1500];
    const RETRYABLE_HTTP_STATUSES = new Set([408, 429, 500, 502, 503, 504]);

    function pluginUrl(target) {
        if (typeof target !== "string" || !target.startsWith("addons/")) {
            throw new Error("Plugin target is invalid.");
        }
        return new URL(target, location.href).href;
    }

    function incompatibilityReason(record) {
        if (record && record.state === "ERROR" && !record.version) return "";
        return window.PluginSandbox.incompatibilityReason(record);
    }

    async function synchronizeCompatibility(records) {
        const incompatibilities = new Map();
        for (const record of records) {
            const reason = incompatibilityReason(record);
            if (reason) incompatibilities.set(record.id_plugin, reason);
        }
        let changed = true;
        while (changed) {
            changed = false;
            for (const record of records) {
                if (incompatibilities.has(record.id_plugin)) continue;
                const dependencyId = Object.keys(record.dependencies || {}).find(
                    (id) => incompatibilities.has(id),
                );
                if (!dependencyId) continue;
                incompatibilities.set(
                    record.id_plugin,
                    `Required dependency "${dependencyId}" is incompatible.`,
                );
                changed = true;
            }
        }
        for (const record of records) {
            const reason = incompatibilities.get(record.id_plugin);
            if (reason) {
                if (
                    record.state !== "INCOMPATIBLE" ||
                    record.enabled ||
                    record.error !== reason
                ) {
                    await window.api.plugins.setState(
                        record.id_plugin,
                        "INCOMPATIBLE",
                        reason,
                    );
                }
                record.state = "INCOMPATIBLE";
                record.enabled = false;
                record.error = reason;
                record.activationApproved = false;
            } else if (record.state === "INCOMPATIBLE") {
                await window.api.plugins.setState(
                    record.id_plugin,
                    "DISABLED",
                    "",
                );
                record.state = "DISABLED";
                record.enabled = false;
                record.error = "";
            }
        }
        return incompatibilities;
    }

    async function authorizeHostCapability(record, capability) {
        const records = await window.api.plugins.list();
        const current = records.find(
            (item) => item.id_plugin === record.id_plugin,
        );
        if (!current) {
            throw new Error(`Plugin "${record.id_plugin}" is no longer installed.`);
        }
        const permissionManager = window.PluginPermissionManager.create({
            pluginId: record.id_plugin,
            declaredPermissions: record.permissions,
            grantedPermissions: current.grantedPermissions,
            supportedCapabilities: [capability],
            onDenied(error) {
                console.error(
                    `[plugin:${record.id_plugin}] Capability denied:`,
                    error,
                );
            },
        });
        return permissionManager.authorize(capability);
    }

    async function readBoundedResponse(response) {
        if (!response.body || typeof response.body.getReader !== "function") {
            const body = await response.text();
            if (new TextEncoder().encode(body).byteLength > MAX_NETWORK_RESPONSE_BYTES) {
                throw Object.assign(
                    new RangeError("Plugin network response exceeds the 128 KB limit."),
                    { code: "PAYLOAD_TOO_LARGE" },
                );
            }
            return body;
        }
        const reader = response.body.getReader();
        const chunks = [];
        let totalBytes = 0;
        while (true) {
            const chunk = await reader.read();
            if (chunk.done) break;
            totalBytes += chunk.value.byteLength;
            if (totalBytes > MAX_NETWORK_RESPONSE_BYTES) {
                await reader.cancel();
                throw Object.assign(
                    new RangeError("Plugin network response exceeds the 128 KB limit."),
                    { code: "PAYLOAD_TOO_LARGE" },
                );
            }
            chunks.push(chunk.value);
        }
        const bytes = new Uint8Array(totalBytes);
        let offset = 0;
        for (const chunk of chunks) {
            bytes.set(chunk, offset);
            offset += chunk.byteLength;
        }
        return new TextDecoder().decode(bytes);
    }

    function networkError(code, message, details = {}) {
        return Object.assign(new Error(message), { code, ...details });
    }

    function retryDelay(attempt, deadline, signal) {
        const delay = NETWORK_RETRY_DELAYS_MS[attempt] + Math.floor(Math.random() * 250);
        return new Promise((resolve, reject) => {
            let timer;
            const finish = () => {
                if (signal) signal.removeEventListener("abort", abort);
                resolve();
            };
            const abort = () => {
                clearTimeout(timer);
                if (signal) signal.removeEventListener("abort", abort);
                reject(
                    networkError(
                        "NETWORK_ERROR",
                        "Plugin network request was aborted.",
                        { retryable: false },
                    ),
                );
            };
            if (signal && signal.aborted) {
                abort();
                return;
            }
            if (signal) signal.addEventListener("abort", abort, { once: true });
            timer = setTimeout(
                finish,
                Math.min(delay, Math.max(0, deadline - Date.now())),
            );
        });
    }

    async function fetchForPlugin(request, signal) {
        const method = request.options.method || "GET";
        const canRetry = method === "GET" || method === "HEAD";
        const deadline = Date.now() + NETWORK_TIMEOUT_MS;
        let retries = 0;
        let attempts = 0;
        while (true) {
            if (Date.now() >= deadline) {
                throw networkError(
                    "NETWORK_ERROR",
                    `Plugin network request timed out after ${NETWORK_TIMEOUT_MS} ms.`,
                    { attempts, retryable: true },
                );
            }
            if (signal && signal.aborted) {
                throw networkError("NETWORK_ERROR", "Plugin network request was aborted.", {
                    attempts,
                    retryable: false,
                });
            }
            attempts++;
            const controller = new AbortController();
            let timedOut = false;
            const abortRequest = () => controller.abort();
            if (signal) signal.addEventListener("abort", abortRequest, { once: true });
            const attemptTimeout = Math.min(
                NETWORK_TIMEOUT_MS / (NETWORK_RETRY_DELAYS_MS.length + 1),
                deadline - Date.now(),
            );
            const timeout = setTimeout(() => {
                timedOut = true;
                controller.abort();
            }, attemptTimeout);
            try {
                const response = await window.fetch(request.url, {
                    ...request.options,
                    signal: controller.signal,
                });
                if (
                    canRetry &&
                    RETRYABLE_HTTP_STATUSES.has(response.status) &&
                    retries < NETWORK_RETRY_DELAYS_MS.length
                ) {
                    if (response.body && typeof response.body.cancel === "function") {
                        await response.body.cancel();
                    }
                    await retryDelay(retries++, deadline, signal);
                    continue;
                }
                if (!response.ok) {
                    throw networkError(
                        "HTTP_ERROR",
                        `Plugin network request failed (HTTP ${response.status}).`,
                        {
                            status: response.status,
                            statusText: response.statusText,
                            attempts,
                            retryable: RETRYABLE_HTTP_STATUSES.has(response.status),
                        },
                    );
                }
                const headers = {};
                for (const name of ["content-type", "etag", "last-modified"]) {
                    const value = response.headers.get(name);
                    if (value) headers[name] = value;
                }
                return {
                    ok: response.ok,
                    status: response.status,
                    statusText: response.statusText,
                    headers,
                    body: await readBoundedResponse(response),
                };
            } catch (error) {
                if (error && error.code === "PAYLOAD_TOO_LARGE") throw error;
                if (error && error.code === "HTTP_ERROR") throw error;
                const offline =
                    typeof navigator !== "undefined" && navigator.onLine === false;
                const code =
                    (error && error.name === "AbortError") || offline
                        ? "NETWORK_ERROR"
                        : error && error.name === "TypeError"
                          ? "CORS_OR_BLOCKED_ERROR"
                          : "NETWORK_ERROR";
                const retryable = !signal?.aborted;
                if (
                    canRetry &&
                    retryable &&
                    retries < NETWORK_RETRY_DELAYS_MS.length &&
                    Date.now() < deadline
                ) {
                    await retryDelay(retries++, deadline, signal);
                    continue;
                }
                throw networkError(
                    code,
                    timedOut
                        ? `Plugin network request timed out within ${NETWORK_TIMEOUT_MS} ms.`
                        : code === "CORS_OR_BLOCKED_ERROR"
                          ? "Plugin network request was blocked by CORS or a network failure."
                          : String(error && error.message || "Plugin network request failed."),
                    {
                        attempts,
                        retryable,
                    },
                );
            } finally {
                clearTimeout(timeout);
                if (signal) signal.removeEventListener("abort", abortRequest);
            }
        }
    }

    function createCapabilityBridge(record) {
        return window.PluginCapabilityBridge.create({
            pluginId: record.id_plugin,
            declaredPermissions: record.permissions,
            getGrantedPermissions: async (id) => {
                const records = await window.api.plugins.list();
                const current = records.find((item) => item.id_plugin === id);
                if (!current) {
                    throw new Error(`Plugin "${id}" is no longer installed.`);
                }
                return current.grantedPermissions || [];
            },
            baseUrl: location.href,
            actions: {
                "ui.toast": ({ message }) => {
                    if (!window.spaTool) {
                        throw new Error("The application notification API is unavailable.");
                    }
                    window.spaTool.toast(message);
                    return true;
                },
                "routes.navigate": ({ routePath }) => {
                    if (!CORE_ROUTES.has(routePath) || !window.spaTool) {
                        throw new RangeError("The requested application route is unavailable.");
                    }
                    window.spaTool.go(routePath);
                    return true;
                },
                "i18n.translate": ({ key, fallback }) => {
                    if (typeof window.t !== "function") {
                        throw new Error("The application localization API is unavailable.");
                    }
                    return String(
                        window.t(`plugin.${record.id_plugin}.${key}`, fallback),
                    );
                },
                "network.fetch": async (request, signal) => {
                    const response = await fetchForPlugin(request, signal);
                    const active = activePlugins.get(record.id_plugin);
                    if (active && active.networkError) {
                        active.networkError = null;
                        await setRuntimeState(record.id_plugin, "LOADED");
                        await refresh();
                    }
                    return response;
                },
                "storage.read": (pluginId, args) =>
                    window.api.plugins.readData(pluginId, args.key),
                "storage.write": (pluginId, args) =>
                    window.api.plugins.writeData(
                        pluginId,
                        args.key,
                        args.value,
                    ),
            },
            onDenied(error) {
                console.error(
                    `[plugin:${record.id_plugin}] Capability denied:`,
                    error,
                );
            },
        });
    }

    async function registerLocales(record, active) {
        if (!record.localeFiles || !record.localeFiles.length) return;
        if (!window.I18nLocale || !window.I18nPlugins) {
            throw new Error("The application localization API is unavailable.");
        }
        for (const file of record.localeFiles) {
            try {
                await authorizeHostCapability(record, "i18n.locale.read");
                let source;
                if (typeof window.api.plugins.readFile === "function") {
                    source = JSON.parse(await window.api.plugins.readFile(file));
                } else {
                    const response = await fetch(pluginUrl(file));
                    if (!response.ok) throw new Error(`HTTP ${response.status}`);
                    source = await response.json();
                }
                const payload = window.I18nLocale.normalize(source);
                const locale = String(
                    payload.metadata.lang_code ||
                        file.split("/").pop().replace(/\.json$/i, ""),
                ).toLowerCase();
                window.I18nPlugins.register(
                    record.id_plugin,
                    locale,
                    payload.translations,
                );
            } catch (error) {
                console.warn(
                    `[plugin:${record.id_plugin}] Unable to load locale ${file}:`,
                    error,
                );
            }
        }
        active.cleanups.push(() =>
            window.I18nPlugins.unregister(record.id_plugin),
        );
    }

    async function disposeActive(active) {
        const errors = [];
        if (active.bridge) active.bridge.close();
        if (active.sandbox) {
            try {
                await active.sandbox.stop();
            } catch (error) {
                errors.push(error);
            }
        }
        for (let index = active.cleanups.length - 1; index >= 0; index--) {
            try {
                await active.cleanups[index]();
            } catch (error) {
                errors.push(error);
            }
        }
        active.cleanups.length = 0;
        return errors;
    }

    async function handleRuntimeFailure(record, active, error) {
        if (active.failurePromise) return active.failurePromise;
        active.failing = true;
        active.failurePromise = (async () => {
            const cleanupErrors = await disposeActive(active);
            if (activePlugins.get(record.id_plugin) === active) {
                activePlugins.delete(record.id_plugin);
            }
            const message = [
                error && error.message ? error.message : String(error),
                ...cleanupErrors.map((item) => `cleanup: ${item.message}`),
            ].join("\n");
            try {
                await window.api.plugins.setState(
                    record.id_plugin,
                    "ERROR",
                    message,
                );
            } catch (stateError) {
                console.error(
                    `[plugin:${record.id_plugin}] Unable to save failure state:`,
                    stateError,
                );
            }
            console.error(`[plugin:${record.id_plugin}] Runtime failed:`, error);
            await refresh().catch((refreshError) =>
                console.error(
                    `[plugin:${record.id_plugin}] Unable to refresh after runtime failure:`,
                    refreshError,
                ),
            );
        })();
        return active.failurePromise;
    }

    async function setRuntimeState(id, state, message = "") {
        if (
            state !== "LOADING" &&
            state !== "LOADED" &&
            state !== "NETWORK_UNAVAILABLE"
        ) {
            throw new TypeError(`Unsupported transient plugin state: ${state}`);
        }
        // Plugin stores keep these lifecycle states in memory; only configuration and ERROR are persisted.
        return window.api.plugins.setState(id, state, message);
    }

    async function activate(record) {
        if (!pluginModeEnabled) {
            throw new Error("Unlock Plugin Mode before loading plugins.");
        }
        const reason = incompatibilityReason(record);
        if (reason) {
            await window.api.plugins.setState(
                record.id_plugin,
                "INCOMPATIBLE",
                reason,
            );
            throw new Error(reason);
        }
        const existing = activePlugins.get(record.id_plugin);
        if (existing) {
            await existing.promise;
            return;
        }
        const active = {
            bridge: null,
            sandbox: null,
            cleanups: [],
            promise: null,
            initializing: true,
            failing: false,
            failurePromise: null,
            runtimeError: null,
            networkError: null,
        };
        activePlugins.set(record.id_plugin, active);
        active.promise = (async () => {
            try {
                await setRuntimeState(record.id_plugin, "LOADING");
                await registerLocales(record, active);
                if (typeof window.api.plugins.readEntry !== "function") {
                    throw new Error("The host plugin entry reader is unavailable.");
                }
                const source = await window.api.plugins.readEntry(
                    record.id_plugin,
                );
                active.bridge = createCapabilityBridge(record);
                active.sandbox = window.PluginSandbox.create({
                    pluginId: record.id_plugin,
                    source,
                    metadata: {
                        name: record.name,
                        version: record.version,
                        description: record.desc,
                    },
                    onRequest: (request) =>
                        active.bridge.invoke(
                            { method: request.method, args: request.args },
                            { signal: request.signal },
                        ),
                    onNetworkUnavailable: (error) => {
                        active.networkError = error;
                        if (!active.initializing && !active.failing) {
                            setRuntimeState(
                                record.id_plugin,
                                "NETWORK_UNAVAILABLE",
                                error.message,
                            )
                                .then(refresh)
                                .catch((stateError) =>
                                    console.error(
                                        `[plugin:${record.id_plugin}] Unable to save network state:`,
                                        stateError,
                                    ),
                                );
                        }
                    },
                    onError: (error) => {
                        active.runtimeError = error;
                        if (!active.initializing && !active.failing) {
                            handleRuntimeFailure(record, active, error).catch(
                                (failureError) =>
                                    console.error(
                                        `[plugin:${record.id_plugin}] Unable to isolate runtime failure:`,
                                        failureError,
                                    ),
                            );
                        }
                    },
                });
                await active.sandbox.start();
                const routeFile = `addons/routes/${record.id_plugin}/route.js`;
                if ((record.installedFiles || []).includes(routeFile)) {
                    await authorizeHostCapability(record, "routes.register");
                    if (typeof window.spaTool?.loadPluginRoutes !== "function") {
                        throw new Error("The SPA plugin route loader is unavailable.");
                    }
                    const registeredRoutes = await window.spaTool.loadPluginRoutes(
                        record.id_plugin,
                        record.installedFiles,
                    );
                    if (registeredRoutes.length) {
                        active.cleanups.push(() =>
                            window.spaTool.unregisterPluginRoutes(record.id_plugin),
                        );
                    }
                }
                if (active.runtimeError) {
                    active.initializing = false;
                    await handleRuntimeFailure(
                        record,
                        active,
                        active.runtimeError,
                    );
                    throw active.runtimeError;
                }
                await setRuntimeState(
                    record.id_plugin,
                    active.networkError ? "NETWORK_UNAVAILABLE" : "LOADED",
                    active.networkError ? active.networkError.message : "",
                );
                active.initializing = false;
                if (active.runtimeError) {
                    await handleRuntimeFailure(
                        record,
                        active,
                        active.runtimeError,
                    );
                    throw active.runtimeError;
                }
                return true;
            } catch (error) {
                active.initializing = false;
                if (active.failurePromise) {
                    await active.failurePromise;
                } else {
                    const cleanupErrors = await disposeActive(active);
                    if (cleanupErrors.length) {
                        console.error(
                            `[plugin:${record.id_plugin}] Activation cleanup failed:`,
                            cleanupErrors,
                        );
                    }
                    try {
                        await window.api.plugins.setState(
                            record.id_plugin,
                            "ERROR",
                            [
                                error && error.message
                                    ? error.message
                                    : String(error),
                                ...cleanupErrors.map(
                                    (item) => `cleanup: ${item.message}`,
                                ),
                            ].join("\n"),
                        );
                    } catch (stateError) {
                        console.error(
                            `[plugin:${record.id_plugin}] Unable to save failure state:`,
                            stateError,
                        );
                    }
                }
                if (activePlugins.get(record.id_plugin) === active) {
                    activePlugins.delete(record.id_plugin);
                }
                console.error(`[plugin:${record.id_plugin}] Activation failed:`, error);
                throw error;
            }
        })();
        return active.promise;
    }

    async function deactivate(id) {
        const active = activePlugins.get(id);
        if (active) {
            try {
                await active.promise;
            } catch (error) {
                console.error(
                    `[plugin:${id}] Continuing deactivation after activation failure:`,
                    error,
                );
            }
            const cleanupErrors = await disposeActive(active);
            if (activePlugins.get(id) === active) activePlugins.delete(id);
            if (cleanupErrors.length) {
                console.error(
                    `[plugin:${id}] Cleanup failed:`,
                    cleanupErrors,
                );
            }
        }
        await window.api.plugins.setState(id, "DISABLED", "");
    }

    async function enable(id) {
        if (!pluginModeEnabled) {
            throw new Error("Unlock Plugin Mode before loading plugins.");
        }
        const records = await window.api.plugins.list();
        const installed = new Map(
            records.map((record) => [record.id_plugin, record]),
        );
        const target = installed.get(id);
        if (!target) throw new Error(`Plugin "${id}" is not installed.`);
        const findIncompatibility = (record, visited = new Set()) => {
            if (visited.has(record.id_plugin)) return null;
            visited.add(record.id_plugin);
            const reason = incompatibilityReason(record);
            if (reason) return { record, reason };
            for (const dependencyId of Object.keys(record.dependencies || {})) {
                const dependency = installed.get(dependencyId);
                if (!dependency) continue;
                const incompatible = findIncompatibility(dependency, visited);
                if (incompatible) return incompatible;
            }
            return null;
        };
        const incompatibleDependency = findIncompatibility(target);
        if (incompatibleDependency) {
            await window.api.plugins.setState(
                incompatibleDependency.record.id_plugin,
                "INCOMPATIBLE",
                incompatibleDependency.reason,
            );
            throw new Error(
                `Plugin "${incompatibleDependency.record.id_plugin}" is incompatible: ${incompatibleDependency.reason}`,
            );
        }
        const plan = await window.api.plugins.planEnable(id);
        const incompatible = plan
            .map((record) => ({
                record,
                reason: incompatibilityReason(record),
            }))
            .find((item) => item.reason);
        if (incompatible) {
            await window.api.plugins.setState(
                incompatible.record.id_plugin,
                "INCOMPATIBLE",
                incompatible.reason,
            );
            throw new Error(
                `Plugin "${incompatible.record.id_plugin}" is incompatible: ${incompatible.reason}`,
            );
        }
        for (const record of plan) {
            try {
                await activate(record);
            } catch (error) {
                throw new Error(
                    `Unable to activate "${record.id_plugin}": ${error.message}`,
                );
            }
        }
    }

    async function disable(id) {
        const plan = await window.api.plugins.planDisable(id);
        if (plan.canceled) return false;
        for (const pluginId of plan.pluginIds) {
            await deactivate(pluginId);
        }
        return true;
    }

    function renderPluginCard(record) {
        const reason =
            incompatibilityReason(record) ||
            (record.state === "INCOMPATIBLE"
                ? record.error || "This plugin is incompatible."
                : "");
        const state = reason ? "INCOMPATIBLE" : record.state;
        const card = document.createElement("article");
        card.className = "home-card plugin-card";
        const icon = document.createElement("span");
        icon.className = "hc-icon";
        icon.textContent = "🔌";
        const body = document.createElement("div");
        body.className = "hc-body";

        const name = document.createElement("strong");
        name.className = "hc-name";
        name.textContent = record.name || record.id_plugin;
        const description = document.createElement("span");
        description.className = "hc-desc";
        description.textContent = record.desc || "";
        const metadata = document.createElement("p");
        metadata.className = "plugin-meta";
        metadata.textContent = `Version ${record.version || "?"} · ID ${record.id_plugin} · ${stateLabels[state] || state}`;
        body.append(name, description, metadata);
        if (record.dependencies && Object.keys(record.dependencies).length) {
            const dependencies = document.createElement("p");
            dependencies.className = "plugin-meta";
            dependencies.textContent = `Dependencies: ${Object.entries(record.dependencies)
                .map(([id, range]) => `${id} ${range}`)
                .join(", ")}`;
            body.append(dependencies);
        }
        if (record.permissions && record.permissions.length) {
            const permissions = document.createElement("p");
            permissions.className = "plugin-permissions";
            permissions.textContent = `Requested: ${record.permissions.join(", ")} · Granted: ${(record.grantedPermissions || []).join(", ") || "none"}`;
            body.append(permissions);
        }
        if (reason || record.error) {
            const error = document.createElement("p");
            error.className = "plugin-error";
            error.textContent = reason || record.error;
            body.append(error);
        }

        const actions = document.createElement("div");
        actions.className = "plugin-actions";
        const addAction = (action, label, disabled) => {
            const button = document.createElement("button");
            button.type = "button";
            button.dataset.pluginAction = action;
            button.dataset.pluginId = record.id_plugin;
            button.textContent = label;
            button.disabled = !!disabled;
            actions.append(button);
        };
        if (record.enabled) addAction("disable", "Disable", false);
        else addAction("enable", "Enable", !!reason);
        addAction("update", "Update", record.enabled);
        addAction("permissions", "Revoke permissions", record.enabled);
        addAction(
            "uninstall",
            "Uninstall",
            record.enabled || record.manuallyPlaced,
        );
        card.append(icon, body, actions);
        return card;
    }

    async function refresh() {
        const grid = document.querySelector("#plugin-zone .plugin-grid");
        if (!grid || !window.api || !window.api.plugins) return;
        const records = await window.api.plugins.list();
        await synchronizeCompatibility(records);
        const fragment = document.createDocumentFragment();
        for (const record of records) fragment.append(renderPluginCard(record));
        grid.replaceChildren(fragment);
    }

    function isPluginModeActive() {
        const liveState =
            window.spaTool &&
            typeof window.spaTool.isPluginModeEnabled === "function"
                ? window.spaTool.isPluginModeEnabled()
                : null;
        if (typeof liveState === "boolean") {
            pluginModeEnabled = liveState;
        }
        return pluginModeEnabled;
    }

    async function handleAction(action, id) {
        if (!isPluginModeActive()) {
            throw new Error("Unlock Plugin Mode before managing plugins.");
        }
        if (action === "enable") await enable(id);
        else if (action === "disable") await disable(id);
        else if (action === "install") await window.api.plugins.install();
        else if (action === "select-folder") {
            await window.api.plugins.selectDirectory();
            await refresh();
        }
        else if (action === "update") await window.api.plugins.update(id);
        else if (action === "uninstall") {
            const record = (await window.api.plugins.list()).find(
                (item) => item.id_plugin === id,
            );
            if (record && record.enabled && !(await disable(id))) return;
            await window.api.plugins.uninstall(id);
        } else if (action === "permissions") {
            await window.api.plugins.revokePermissions(id);
        }
        await refresh();
    }

    async function loadEnabledPlugins() {
        if (!pluginModeEnabled || startupPromise) return startupPromise;
        startupPromise = (async () => {
            const records = await window.api.plugins.list();
            const incompatibilities =
                await synchronizeCompatibility(records);
            const startup = await window.api.plugins.enabledPlan();
            for (const id of startup.order) {
                if (incompatibilities.has(id)) continue;
                const record = records.find((item) => item.id_plugin === id);
                if (!record) continue;
                try {
                    await activate(record);
                } catch (error) {
                    console.error(`[plugin:${id}] Unable to start enabled plugin:`, error);
                }
            }
            for (const [id, error] of Object.entries(startup.errors || {})) {
                if (incompatibilities.has(id)) continue;
                await window.api.plugins.setState(id, "ERROR", error);
            }
            await refresh();
        })();
        try {
            await startupPromise;
        } finally {
            startupPromise = null;
        }
    }

    async function initialize() {
        const isCapacitorNative = !!(
            window.Capacitor &&
            typeof window.Capacitor.isNativePlatform === "function" &&
            window.Capacitor.isNativePlatform()
        );
        if (
            !window.PluginPermissionManager ||
            !window.PluginCapabilityBridge ||
            !window.PluginSandbox
        ) {
            console.error("[plugins] A required plugin security module failed to load.");
            return;
        }
        if (!window.api || !window.api.plugins) {
            if (!window.PluginWebStore || !window.PluginCore || !window.JSZip) {
                if (window.spaTool?.setPluginModeLocked) {
                    window.spaTool.setPluginModeLocked(true);
                }
                console.error("[plugins] The browser plugin store failed to load.");
                return;
            }
            window.api = window.api || {};
            window.api.plugins = window.PluginWebStore.create();
            webPluginStore = true;
        }
        try {
            const lockFileBase = new URL("./", document.baseURI).href;
            const locked = await window.PluginWebStore.isLockFilePresent(
                window.fetch.bind(window),
                lockFileBase,
            );
            lockCheckError = null;
            if (window.spaTool?.setPluginModeLocked) {
                window.spaTool.setPluginModeLocked(locked);
            }
            if (locked) return;
        } catch (error) {
            if (window.spaTool?.setPluginModeLocked) {
                window.spaTool.setPluginModeLocked(true);
            }
            const message = `Unable to verify addons/lock.json: ${
                error && error.message ? error.message : String(error)
            }`;
            const lockError = Object.assign(new Error(message), {
                code: "PLUGIN_LOCK_CHECK_FAILED",
                causeCode: String(error && error.code || ""),
            });
            lockCheckError = {
                code: lockError.code,
                causeCode: lockError.causeCode,
                message,
                retryLabel: "Retry",
                retry: initialize,
            };
            console.error("[plugins] Plugin mode lock-file verification failed.", lockError);
            if (window.spaTool) window.spaTool.toast(message);
            if (typeof window.dispatchEvent === "function") {
                window.dispatchEvent(
                    new CustomEvent("plugin-lock-check-error", {
                        detail: {
                            ...lockCheckError,
                        },
                    }),
                );
            }
            return;
        }
        const folderButton = document.querySelector("#plugin-zone .plugin-folder");
        const canSelectPluginDirectory = () =>
            webPluginStore &&
            typeof window.api.plugins.selectDirectory === "function" &&
            (isCapacitorNative
                ? typeof window.Capacitor?.Plugins?.PluginDirectory
                      ?.pickDirectory === "function"
                : typeof window.showDirectoryPicker === "function");
        if (folderButton) {
            folderButton.hidden = !canSelectPluginDirectory();
        }
        pluginModeEnabled = !!(
            window.spaTool &&
            window.spaTool.isPluginModeEnabled &&
            window.spaTool.isPluginModeEnabled()
        );
        document.addEventListener("click", async (event) => {
            const button = event.target.closest(
                "#plugin-zone button[data-plugin-action]",
            );
            if (!button || button.disabled) return;
            event.preventDefault();
            event.stopPropagation();
            try {
                await handleAction(
                    button.dataset.pluginAction,
                    button.dataset.pluginId,
                );
            } catch (error) {
                console.error("[plugins] Plugin management action failed:", error);
                if (window.spaTool) window.spaTool.toast(error.message);
                await refresh();
            }
        });
        document.addEventListener("click", async (event) => {
            if (!event.target.closest("#plugin-zone .add-plugin")) return;
            event.preventDefault();
            event.stopPropagation();
            try {
                await handleAction("install");
                await refresh();
            } catch (error) {
                console.error("[plugins] Plugin installation failed:", error);
                if (window.spaTool) window.spaTool.toast(error.message);
                await refresh();
            }
        });
        window.addEventListener("plugin-home-render", () => {
            const folderPicker = document.querySelector(
                "#plugin-zone .plugin-folder",
            );
            if (folderPicker) {
                folderPicker.hidden = !canSelectPluginDirectory();
            }
            refresh().catch((error) =>
                console.error("[plugins] Unable to refresh plugin cards:", error),
            );
            for (const [id, active] of activePlugins) {
                active.sandbox.dispatch("home-render").catch((error) =>
                    console.error(`[plugin:${id}] Unable to dispatch home event:`, error),
                );
            }
        });
        window.addEventListener("plugin-mode-enabled", () => {
            pluginModeEnabled = true;
            loadEnabledPlugins().catch((error) =>
                console.error("[plugins] Unable to start enabled plugins:", error),
            );
        });

        try {
            await refresh();
            if (pluginModeEnabled) await loadEnabledPlugins();
        } catch (error) {
            console.error("[plugins] Unable to initialize plugin manager:", error);
        }
    }

    window.PluginLoader = Object.freeze({
        retryLockCheck: initialize,
        get lockError() {
            return lockCheckError;
        },
    });
    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", initialize, { once: true });
    } else {
        initialize();
    }
})();
