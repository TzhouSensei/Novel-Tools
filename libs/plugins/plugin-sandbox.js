(function (root, factory) {
    const sandbox = factory();
    if (typeof module !== "undefined" && module.exports) {
        module.exports = sandbox;
    } else {
        root.PluginSandbox = sandbox;
    }
})(globalThis, function () {
    "use strict";

    const MAX_SOURCE_LENGTH = 2 * 1024 * 1024;
    const MAX_MESSAGE_LENGTH = 256 * 1024;
    const ACTIVATION_TIMEOUT_MS = 10000;
    const STOP_TIMEOUT_MS = 300;
    const ALLOWED_EVENTS = new Set(["home-render"]);

    function incompatibilityReason(record) {
        if (!record || record.runtime !== "sandbox-worker-v1") {
            return "Legacy plugin execution is blocked; this plugin has no supported sandbox runtime.";
        }
        if (
            typeof record.entryTarget !== "string" ||
            !/^addons\/(?:[^/]+\/)*[^/]+\.js$/i.test(record.entryTarget) ||
            record.entryTarget.split("/").some((part) => part === "." || part === "..")
        ) {
            return "The sandbox runtime requires a JavaScript entry file under addons/.";
        }
        if (record.overrideEntryTarget) {
            return "Legacy override modules cannot run in the sandbox.";
        }
        return "";
    }

    function workerBootstrap() {
        const pending = new Map();
        const callbacks = new Map();
        const cleanupCallbacks = [];
        const allowedEvents = new Set(["home-render"]);
        let nextRequestId = 0;
        let nextCallbackId = 0;
        let nextTimerId = 0;
        let active = true;
        let activateCleanup = null;
        let pluginId = "";
        let metadata = {};

        function send(message) {
            self.postMessage(message);
        }

        function reportError(error, type) {
            send({
                type: type || "callback-error",
                message: String(error && error.message ? error.message : error)
                    .slice(0, 1000),
            });
        }

        function isTemporaryNetworkError(error) {
            return !!(
                error &&
                (error.code === "NETWORK_ERROR" ||
                    error.code === "CORS_OR_BLOCKED_ERROR" ||
                    (error.code === "HTTP_ERROR" && error.retryable))
            );
        }

        function reportNetworkUnavailable(error) {
            send({
                type: "network-unavailable",
                error: {
                    code: String(error && error.code || "NETWORK_ERROR"),
                    message: String(error && error.message || error).slice(0, 1000),
                },
            });
        }

        function handlePluginError(error, type) {
            if (isTemporaryNetworkError(error)) reportNetworkUnavailable(error);
            else reportError(error, type);
        }

        function call(method, args, signal) {
            if (!active) {
                return Promise.reject(new Error("Plugin runtime is stopped."));
            }
            if (signal && signal.aborted) {
                return Promise.reject(
                    Object.assign(new Error("Plugin network request was aborted."), {
                        name: "AbortError",
                        code: "NETWORK_ERROR",
                    }),
                );
            }
            return new Promise((resolve, reject) => {
                const id = ++nextRequestId;
                const abort = () => {
                    if (!pending.delete(id)) return;
                    send({ type: "cancel", id });
                    reject(
                        Object.assign(
                            new Error("Plugin network request was aborted."),
                            { name: "AbortError", code: "NETWORK_ERROR" },
                        ),
                    );
                };
                pending.set(id, { resolve, reject, signal, abort });
                if (signal) signal.addEventListener("abort", abort, { once: true });
                send({ type: "request", id, method, args });
            });
        }

        function addCleanup(cleanup) {
            if (!active) throw new Error("Plugin runtime is stopped.");
            if (typeof cleanup !== "function") {
                throw new TypeError("Cleanup callbacks must be functions.");
            }
            cleanupCallbacks.push(cleanup);
            return cleanup;
        }

        function clearTimer(timer) {
            clearTimeout(timer);
            clearInterval(timer);
        }

        async function schedule(callback, delay, args, repeating) {
            if (typeof callback !== "function") {
                throw new TypeError("Timer callback must be a function.");
            }
            if (nextTimerId >= 64) {
                throw new RangeError("Plugin timer limit reached.");
            }
            const interval = Math.max(
                10,
                Math.min(Number.isFinite(Number(delay)) ? Number(delay) : 0, 86400000),
            );
            const id = ++nextTimerId;
            let timer;
            let cancelled = false;
            const cancel = () => {
                cancelled = true;
                clearTimer(timer);
            };
            const fire = async () => {
                if (!active || cancelled) return;
                try {
                    await call("permission.authorize", {
                        capability: "ui.timers",
                    });
                    if (active && !cancelled) await callback(...args);
                } catch (error) {
                    const temporaryNetworkError = isTemporaryNetworkError(error);
                    if (repeating && !temporaryNetworkError) cancel();
                    if (
                        !error ||
                        ![
                            "PERMISSION_NOT_GRANTED",
                            "PERMISSION_NOT_DECLARED",
                            "PERMISSION_STATE_UNAVAILABLE",
                            "CAPABILITY_UNAVAILABLE",
                        ].includes(error.code)
                    ) {
                        handlePluginError(error);
                    }
                    if (repeating && temporaryNetworkError && active) {
                        timer = setTimeout(fire, interval);
                    }
                    return;
                }
                if (repeating && active && !cancelled) {
                    timer = setTimeout(fire, interval);
                }
            };
            await call("permission.authorize", { capability: "ui.timers" });
            if (!cancelled) timer = setTimeout(fire, interval);
            cleanupCallbacks.push(cancel);
            return id;
        }

        function makeResponse(response) {
            const data = response || {};
            const headers = Object.freeze(
                data.headers && typeof data.headers === "object"
                    ? data.headers
                    : {},
            );
            const body = typeof data.body === "string" ? data.body : "";
            return Object.freeze({
                ok: data.ok === true,
                status: Number(data.status) || 0,
                statusText: String(data.statusText || ""),
                headers: Object.freeze({
                    get(name) {
                        return headers[String(name).toLowerCase()] || null;
                    },
                }),
                async text() {
                    return body;
                },
                async json() {
                    return JSON.parse(body);
                },
            });
        }

        function createApi() {
            const api = Object.create(null);
            api.id = pluginId;
            api.metadata = Object.freeze(metadata);
            api.hasPermission = (permission) =>
                call("permissions.has", { permission });
            api.on = (eventName, listener) => {
                if (!allowedEvents.has(eventName)) {
                    throw new TypeError(`Unsupported plugin event: ${eventName}`);
                }
                if (typeof listener !== "function") {
                    throw new TypeError("Event listener must be a function.");
                }
                const callbackId = ++nextCallbackId;
                return call("permission.authorize", {
                    capability: "ui.events",
                }).then(() => {
                    callbacks.set(callbackId, { eventName, listener });
                    const cleanup = () => callbacks.delete(callbackId);
                    addCleanup(cleanup);
                    return cleanup;
                });
            };
            api.setTimeout = (callback, delay, ...args) =>
                schedule(callback, delay, args, false);
            api.setInterval = (callback, delay, ...args) =>
                schedule(callback, delay, args, true);
            api.toast = (message) =>
                call("ui.toast", { message: String(message) });
            api.navigate = (routePath) =>
                call("routes.navigate", { routePath });
            api.t = (key, fallback) =>
                call("i18n.translate", { key, fallback });
            api.fetch = async (resource, options = {}) => {
                const { signal, ...requestOptions } = options || {};
                if (
                    signal !== undefined &&
                    (!signal ||
                        typeof signal.addEventListener !== "function" ||
                        typeof signal.removeEventListener !== "function" ||
                        typeof signal.aborted !== "boolean")
                ) {
                    throw new TypeError("Plugin fetch signal is invalid.");
                }
                return makeResponse(
                    await call(
                        "network.fetch",
                        {
                            resource,
                            options: requestOptions,
                        },
                        signal,
                    ),
                );
            };
            api.storage = Object.freeze({
                get(key) {
                    return call("storage.read", { key });
                },
                set(key, value) {
                    return call("storage.write", { key, value });
                },
            });
            api.addCleanup = addCleanup;
            return Object.freeze(api);
        }

        async function stop() {
            if (!active) return;
            active = false;
            const errors = [];
            if (activateCleanup) cleanupCallbacks.push(activateCleanup);
            activateCleanup = null;
            for (
                let index = cleanupCallbacks.length - 1;
                index >= 0;
                index--
            ) {
                try {
                    await cleanupCallbacks[index]();
                } catch (error) {
                    errors.push(error);
                }
            }
            cleanupCallbacks.length = 0;
            callbacks.clear();
            for (const [id, request] of pending) {
                if (request.signal) {
                    request.signal.removeEventListener("abort", request.abort);
                }
                send({ type: "cancel", id });
                request.reject(new Error("Plugin runtime is stopped."));
            }
            pending.clear();
            if (errors.length) reportError(errors[0]);
            send({ type: "stopped" });
            close();
        }

        self.addEventListener("message", async (event) => {
            const message = event.data;
            if (!message || typeof message !== "object") return;
            if (message.type === "initialize" && !pluginId) {
                try {
                    pluginId = message.pluginId;
                    metadata = message.metadata;
                    const sourceUrl = URL.createObjectURL(
                        new Blob([message.source], {
                            type: "text/javascript",
                        }),
                    );
                    try {
                        importScripts(sourceUrl);
                    } finally {
                        URL.revokeObjectURL(sourceUrl);
                    }
                    const activate = self.activate;
                    self.activate = undefined;
                    self.importScripts = undefined;
                    if (typeof activate !== "function") {
                        throw new TypeError(
                            "Sandbox plugin entry must set self.activate(api).",
                        );
                    }
                    let cleanup;
                    try {
                        cleanup = await activate(createApi());
                    } catch (error) {
                        if (!isTemporaryNetworkError(error)) throw error;
                        reportNetworkUnavailable(error);
                        send({ type: "ready" });
                        return;
                    }
                    if (cleanup !== undefined) {
                        if (typeof cleanup !== "function") {
                            throw new TypeError(
                                "Plugin activation must return a cleanup function or undefined.",
                            );
                        }
                        activateCleanup = cleanup;
                    }
                    send({ type: "ready" });
                } catch (error) {
                    reportError(error, "error");
                }
                return;
            }
            if (message.type === "host-response") {
                const request = pending.get(message.id);
                if (!request) return;
                pending.delete(message.id);
                if (request.signal) {
                    request.signal.removeEventListener("abort", request.abort);
                }
                if (message.ok) request.resolve(message.result);
                else {
                    const error = new Error(
                        String(message.error && message.error.message || "Host request failed."),
                    );
                    error.code = String(message.error && message.error.code || "");
                    if (Number.isFinite(message.error && message.error.status)) {
                        error.status = message.error.status;
                    }
                    error.retryable = message.error && message.error.retryable === true;
                    if (Number.isFinite(message.error && message.error.attempts)) {
                        error.attempts = message.error.attempts;
                    }
                    request.reject(error);
                }
                return;
            }
            if (message.type === "event" && message.name === "home-render") {
                const listeners = [...callbacks.entries()].filter(
                    ([, callback]) => callback.eventName === message.name,
                );
                if (!listeners.length) return;
                try {
                    await call("permission.authorize", {
                        capability: "ui.events",
                    });
                    for (const [id, callback] of listeners) {
                        if (!active || !callbacks.has(id)) continue;
                        try {
                            await callback.listener();
                        } catch (error) {
                            handlePluginError(error);
                        }
                    }
                } catch (error) {
                    if (
                        ![
                            "PERMISSION_NOT_GRANTED",
                            "PERMISSION_NOT_DECLARED",
                            "PERMISSION_STATE_UNAVAILABLE",
                            "CAPABILITY_UNAVAILABLE",
                        ].includes(error && error.code)
                    ) {
                        reportError(error);
                    }
                }
                return;
            }
            if (message.type === "ping") {
                send({ type: "pong" });
                return;
            }
            if (message.type === "stop") await stop();
        });

        self.addEventListener("error", (event) => {
            reportError(event.error || event.message, "error");
        });
        self.addEventListener("unhandledrejection", (event) => {
            if (isTemporaryNetworkError(event.reason)) {
                if (typeof event.preventDefault === "function") event.preventDefault();
                reportNetworkUnavailable(event.reason);
                return;
            }
            reportError(event.reason, "error");
        });
    }

    function frameBootstrap(workerSource) {
        let token = "";
        let worker = null;

        function send(message) {
            parent.postMessage(
                { type: "plugin-sandbox", token, message },
                "*",
            );
        }

        addEventListener("message", (event) => {
            if (event.source !== parent || !event.data) return;
            const packet = event.data;
            if (
                !worker &&
                packet.type === "initialize" &&
                typeof packet.token === "string" &&
                packet.token.length >= 32 &&
                typeof packet.source === "string"
            ) {
                token = packet.token;
                const workerUrl = URL.createObjectURL(
                    new Blob([workerSource], { type: "text/javascript" }),
                );
                worker = new Worker(workerUrl);
                worker.onmessage = (workerEvent) => send(workerEvent.data);
                worker.onerror = (error) =>
                    send({
                        type: "error",
                        message: String(error.message || "Plugin Worker failed."),
                    });
                worker.postMessage({
                    type: "initialize",
                    pluginId: packet.pluginId,
                    metadata: packet.metadata,
                    source: packet.source,
                });
                return;
            }
            if (
                worker &&
                packet.type === "host" &&
                packet.token === token &&
                packet.message &&
                typeof packet.message === "object"
            ) {
                worker.postMessage(packet.message);
            }
        });
    }

    function create({
        pluginId,
        source,
        metadata = {},
        onRequest,
        onError = () => {},
        onNetworkUnavailable = () => {},
    } = {}) {
        if (typeof pluginId !== "string" || !/^[a-z0-9_]+$/.test(pluginId)) {
            throw new TypeError("Sandbox plugin ID is invalid.");
        }
        if (
            typeof source !== "string" ||
            !source.trim() ||
            source.length > MAX_SOURCE_LENGTH
        ) {
            throw new TypeError("Sandbox plugin source is invalid or too large.");
        }
        if (typeof onRequest !== "function") {
            throw new TypeError("Sandbox capability request handler is required.");
        }

        let frame = null;
        let started = false;
        let stopped = false;
        let token = "";
        let readyTimer = null;
        let heartbeat = null;
        let lastPong = Date.now();
        let readyResolve;
        let readyReject;
        let readySucceeded = false;
        let stopResolve;
        let fatalReported = false;
        let requestWindowStarted = 0;
        let requestCount = 0;
        const requestControllers = new Map();
        const ready = new Promise((resolve, reject) => {
            readyResolve = resolve;
            readyReject = reject;
        });

        function safeError(value) {
            const error = {
                code: String(value && value.code || "PLUGIN_RUNTIME_ERROR").slice(0, 80),
                message: String(value && value.message || value || "Plugin runtime failed.")
                    .slice(0, 1000),
            };
            if (Number.isFinite(value && value.status)) error.status = value.status;
            if (value && value.retryable === true) error.retryable = true;
            if (Number.isFinite(value && value.attempts)) error.attempts = value.attempts;
            return error;
        }

        function postHostMessage(message) {
            if (
                !frame ||
                !frame.contentWindow ||
                (stopped && message.type !== "stop")
            ) {
                return false;
            }
            frame.contentWindow.postMessage(
                { type: "host", token, message },
                "*",
            );
            return true;
        }

        function reportFatal(value) {
            const error = value instanceof Error ? value : new Error(safeError(value).message);
            if (!fatalReported) {
                fatalReported = true;
                if (readySucceeded && !stopped) {
                    try {
                        onError(error);
                    } catch (handlerError) {
                        console.error("[plugins] Sandbox error handler failed:", handlerError);
                    }
                }
            }
            if (!readySucceeded) readyReject(error);
        }

        function reply(id, ok, result, error) {
            postHostMessage({
                type: "host-response",
                id,
                ok,
                result: ok ? result : undefined,
                error: ok ? undefined : safeError(error),
            });
        }

        function validMessage(message) {
            if (
                !message ||
                typeof message !== "object" ||
                Array.isArray(message) ||
                Object.keys(message).some(
                    (key) => !["type", "id", "method", "args"].includes(key),
                ) ||
                message.type !== "request" ||
                !Number.isSafeInteger(message.id) ||
                message.id < 1 ||
                typeof message.method !== "string" ||
                !message.args ||
                typeof message.args !== "object" ||
                Array.isArray(message.args)
            ) {
                return false;
            }
            try {
                return JSON.stringify(message).length <= MAX_MESSAGE_LENGTH;
            } catch {
                return false;
            }
        }

        function handleRequest(message) {
            if (!validMessage(message)) {
                reportFatal(new Error("Sandbox sent an invalid capability request."));
                return;
            }
            const now = Date.now();
            if (now - requestWindowStarted >= 1000) {
                requestWindowStarted = now;
                requestCount = 0;
            }
            requestCount++;
            if (requestCount > 100) {
                reply(
                    message.id,
                    false,
                    null,
                    Object.assign(new Error("Plugin capability rate limit exceeded."), {
                        code: "RATE_LIMITED",
                    }),
                );
                return;
            }
            const controller = new AbortController();
            requestControllers.set(message.id, controller);
            Promise.resolve()
                .then(() =>
                    onRequest({
                        method: message.method,
                        args: message.args,
                        signal: controller.signal,
                    }),
                )
                .then((result) => {
                    let safeResult = result;
                    if (safeResult === undefined) safeResult = null;
                    const serialized = JSON.stringify(safeResult);
                    if (
                        typeof serialized !== "string" ||
                        serialized.length > MAX_MESSAGE_LENGTH
                    ) {
                        throw Object.assign(
                            new RangeError("Capability response is too large."),
                            { code: "INVALID_CAPABILITY_RESPONSE" },
                        );
                    }
                    reply(message.id, true, JSON.parse(serialized));
                })
                .catch((error) => reply(message.id, false, null, error))
                .finally(() => requestControllers.delete(message.id));
        }

        function handleFrameMessage(event) {
            if (!frame || event.source !== frame.contentWindow) return;
            const packet = event.data;
            if (
                !packet ||
                packet.type !== "plugin-sandbox" ||
                packet.token !== token ||
                !packet.message ||
                typeof packet.message !== "object"
            ) {
                return;
            }
            const message = packet.message;
            if (message.type === "request") {
                handleRequest(message);
            } else if (message.type === "cancel") {
                const controller = requestControllers.get(message.id);
                if (controller) controller.abort();
            } else if (message.type === "ready") {
                clearTimeout(readyTimer);
                readySucceeded = true;
                readyResolve();
                lastPong = Date.now();
                heartbeat = setInterval(() => {
                    if (Date.now() - lastPong > 15000) {
                        reportFatal(new Error("Plugin Worker stopped responding."));
                        stop().catch((error) =>
                            console.error("[plugins] Unable to stop sandbox:", error),
                        );
                        return;
                    }
                    postHostMessage({ type: "ping" });
                }, 5000);
            } else if (message.type === "pong") {
                lastPong = Date.now();
            } else if (message.type === "error") {
                reportFatal(new Error(String(message.message || "Plugin Worker failed.")));
            } else if (message.type === "callback-error") {
                try {
                    onError(new Error(String(message.message || "Plugin callback failed.")));
                } catch (error) {
                    console.error("[plugins] Sandbox error handler failed:", error);
                }
            } else if (message.type === "network-unavailable") {
                const details = message.error || {};
                const error = Object.assign(
                    new Error(String(details.message || "Plugin network is unavailable.")),
                    { code: String(details.code || "NETWORK_ERROR") },
                );
                try {
                    onNetworkUnavailable(error);
                } catch (handlerError) {
                    console.error(
                        "[plugins] Network status handler failed:",
                        handlerError,
                    );
                }
            } else if (message.type === "stopped" && stopResolve) {
                stopResolve();
            }
        }

        async function start() {
            if (started || stopped) {
                throw new Error("Sandbox runtime can only be started once.");
            }
            if (typeof document === "undefined" || !document.body) {
                throw new Error("Sandbox runtime requires a browser document.");
            }
            if (!globalThis.crypto || typeof globalThis.crypto.getRandomValues !== "function") {
                throw new Error("Secure random token generation is unavailable.");
            }
            started = true;
            const bytes = new Uint8Array(24);
            globalThis.crypto.getRandomValues(bytes);
            token = [...bytes]
                .map((byte) => byte.toString(16).padStart(2, "0"))
                .join("");
            frame = document.createElement("iframe");
            frame.setAttribute("sandbox", "allow-scripts");
            frame.setAttribute("aria-hidden", "true");
            frame.tabIndex = -1;
            frame.style.display = "none";
            const workerSource = `(${workerBootstrap.toString()})();`;
            const frameSource = `(${frameBootstrap.toString()})(${JSON.stringify(workerSource)});`;
            frame.srcdoc = `<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline' blob:; worker-src blob:; connect-src 'none'; object-src 'none'; frame-src 'none'; form-action 'none'; base-uri 'none';"><script>${frameSource}<\/script>`;
            frame.addEventListener(
                "load",
                () => {
                    if (stopped) return;
                    frame.contentWindow.postMessage({
                        type: "initialize",
                        token,
                        pluginId,
                        metadata: JSON.parse(JSON.stringify(metadata)),
                        source,
                    }, "*");
                },
                { once: true },
            );
            globalThis.addEventListener("message", handleFrameMessage);
            document.body.appendChild(frame);
            readyTimer = setTimeout(() => {
                reportFatal(new Error("Plugin activation timed out."));
                stop().catch((error) =>
                    console.error("[plugins] Unable to stop sandbox:", error),
                );
            }, ACTIVATION_TIMEOUT_MS);
            return ready;
        }

        async function dispatch(eventName) {
            if (!ALLOWED_EVENTS.has(eventName)) {
                throw new TypeError(`Unsupported plugin event: ${eventName}`);
            }
            if (stopped || !started) return false;
            return postHostMessage({ type: "event", name: eventName });
        }

        async function stop() {
            if (stopped) return;
            stopped = true;
            clearTimeout(readyTimer);
            clearInterval(heartbeat);
            if (frame && frame.contentWindow) {
                const waitForWorker = new Promise((resolve) => {
                    stopResolve = resolve;
                    postHostMessage({ type: "stop" });
                    setTimeout(resolve, STOP_TIMEOUT_MS);
                });
                await waitForWorker;
            }
            globalThis.removeEventListener("message", handleFrameMessage);
            if (frame) frame.remove();
            frame = null;
        }

        return Object.freeze({ start, dispatch, stop, ready });
    }

    return Object.freeze({
        create,
        incompatibilityReason,
        maxSourceLength: MAX_SOURCE_LENGTH,
    });
});
