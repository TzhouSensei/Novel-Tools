(function (root, factory) {
    const permissions =
        typeof module !== "undefined" && module.exports
            ? require("./plugin-permission-manager")
            : root.PluginPermissionManager;
    const bridge = factory(permissions);
    if (typeof module !== "undefined" && module.exports) {
        module.exports = bridge;
    } else {
        root.PluginCapabilityBridge = bridge;
    }
})(globalThis, function (permissionManager) {
    "use strict";

    const MAX_REQUESTS_PER_SECOND = 100;
    const MAX_MESSAGE_LENGTH = 256 * 1024;
    const MAX_NETWORK_BODY_LENGTH = 64 * 1024;
    const MAX_STORAGE_VALUE_LENGTH = 256 * 1024;
    const BASE_CAPABILITIES = ["ui.events", "ui.timers"];
    const NETWORK_METHODS = new Set([
        "GET",
        "HEAD",
        "POST",
        "PUT",
        "PATCH",
        "DELETE",
    ]);

    class PluginCapabilityBridgeError extends Error {
        constructor(code, message) {
            super(message);
            this.name = "PluginCapabilityBridgeError";
            this.code = code;
        }
    }

    function fail(code, message) {
        throw new PluginCapabilityBridgeError(code, message);
    }

    function hasOnlyKeys(value, required, optional = []) {
        if (
            !value ||
            typeof value !== "object" ||
            Array.isArray(value) ||
            Object.keys(value).some(
                (key) => !required.includes(key) && !optional.includes(key),
            ) ||
            required.some((key) => !Object.prototype.hasOwnProperty.call(value, key))
        ) {
            return false;
        }
        return true;
    }

    function validateStorageKey(key) {
        if (
            typeof key !== "string" ||
            !key.trim() ||
            key.length > 256 ||
            /[\x00-\x1f\x7f]/.test(key)
        ) {
            fail(
                "INVALID_CAPABILITY_ARGUMENTS",
                "Storage keys must be non-empty strings no longer than 256 characters.",
            );
        }
    }

    function validateNetworkRequest(args, baseUrl) {
        if (!hasOnlyKeys(args, ["resource"], ["options"])) {
            fail(
                "INVALID_CAPABILITY_ARGUMENTS",
                "Network requests must contain only a URL and optional request options.",
            );
        }
        if (typeof args.resource !== "string" || args.resource.length > 4096) {
            fail("INVALID_CAPABILITY_ARGUMENTS", "Network URL is invalid.");
        }
        let url;
        try {
            url = new URL(args.resource, baseUrl);
        } catch {
            fail("INVALID_CAPABILITY_ARGUMENTS", "Network URL is invalid.");
        }
        if (
            !["http:", "https:"].includes(url.protocol) ||
            url.username ||
            url.password
        ) {
            fail(
                "INVALID_CAPABILITY_ARGUMENTS",
                "Only credential-free HTTP and HTTPS requests are allowed.",
            );
        }

        const options = args.options === undefined ? {} : args.options;
        if (!hasOnlyKeys(options, [], ["method", "headers", "body"])) {
            fail(
                "INVALID_CAPABILITY_ARGUMENTS",
                "Network request options contain unsupported fields.",
            );
        }
        const method = String(options.method || "GET").toUpperCase();
        if (!NETWORK_METHODS.has(method)) {
            fail("INVALID_CAPABILITY_ARGUMENTS", "Network request method is not allowed.");
        }
        const headers = {};
        if (options.headers !== undefined) {
            if (
                !options.headers ||
                typeof options.headers !== "object" ||
                Array.isArray(options.headers)
            ) {
                fail("INVALID_CAPABILITY_ARGUMENTS", "Network headers are invalid.");
            }
            const allowedHeaders = new Set([
                "accept",
                "content-type",
                "if-none-match",
            ]);
            for (const [name, value] of Object.entries(options.headers)) {
                const normalizedName = name.toLowerCase();
                if (
                    !allowedHeaders.has(normalizedName) ||
                    typeof value !== "string" ||
                    value.length > 512
                ) {
                    fail(
                        "INVALID_CAPABILITY_ARGUMENTS",
                        `Network header "${name}" is not allowed.`,
                    );
                }
                headers[normalizedName] = value;
            }
        }
        let body;
        if (options.body !== undefined) {
            if (typeof options.body !== "string") {
                fail(
                    "INVALID_CAPABILITY_ARGUMENTS",
                    "Network request bodies must be strings.",
                );
            }
            if (options.body.length > MAX_NETWORK_BODY_LENGTH) {
                fail(
                    "INVALID_CAPABILITY_ARGUMENTS",
                    "Network request body exceeds the allowed size.",
                );
            }
            if (method === "GET" || method === "HEAD") {
                fail(
                    "INVALID_CAPABILITY_ARGUMENTS",
                    `${method} requests cannot contain a body.`,
                );
            }
            body = options.body;
        }
        return {
            url: url.href,
            options: {
                method,
                headers,
                body,
                credentials: "omit",
                redirect: "error",
                cache: "no-store",
            },
        };
    }

    function create({
        pluginId,
        declaredPermissions,
        getGrantedPermissions,
        baseUrl,
        actions,
        onDenied,
    } = {}) {
        if (typeof pluginId !== "string" || !/^[a-z0-9_]+$/.test(pluginId)) {
            throw new TypeError("Capability Bridge plugin ID is invalid.");
        }
        if (typeof getGrantedPermissions !== "function") {
            throw new TypeError("Capability Bridge requires a permission-state reader.");
        }
        if (!actions || typeof actions !== "object" || Array.isArray(actions)) {
            throw new TypeError("Capability Bridge host actions are required.");
        }
        let resolvedBaseUrl;
        try {
            resolvedBaseUrl = new URL(baseUrl).href;
        } catch {
            throw new TypeError("Capability Bridge base URL is invalid.");
        }

        let active = true;
        let requestWindowStarted = 0;
        let requestCount = 0;
        const supportedCapabilities = [...BASE_CAPABILITIES];
        const methodCapabilities = {
            "ui.toast": "ui.toast",
            "routes.navigate": "routes.navigate",
            "i18n.translate": "i18n.translate",
            "network.fetch": "network.fetch",
            "storage.read": "storage.read",
            "storage.write": "storage.write",
        };
        for (const [method, capability] of Object.entries(methodCapabilities)) {
            if (typeof actions[method] === "function") {
                supportedCapabilities.push(capability);
            }
        }

        async function createPermissionManager() {
            let grants = [];
            let stateError = null;
            try {
                grants = await getGrantedPermissions(pluginId);
                if (!Array.isArray(grants)) {
                    throw new TypeError("Host permission state is not an array.");
                }
            } catch (error) {
                stateError = error;
            }
            return permissionManager.create({
                pluginId,
                declaredPermissions,
                getGrantedPermissions() {
                    if (stateError) throw stateError;
                    return grants;
                },
                supportedCapabilities,
                onDenied,
            });
        }

        function validateEnvelope(request) {
            if (
                !hasOnlyKeys(request, ["method", "args"]) ||
                typeof request.method !== "string" ||
                !request.args ||
                typeof request.args !== "object" ||
                Array.isArray(request.args)
            ) {
                fail(
                    "INVALID_BRIDGE_REQUEST",
                    "Capability request must contain only a method and argument object.",
                );
            }
            try {
                if (JSON.stringify(request).length > MAX_MESSAGE_LENGTH) {
                    fail(
                        "INVALID_BRIDGE_REQUEST",
                        "Capability request exceeds the allowed size.",
                    );
                }
            } catch (error) {
                if (error instanceof PluginCapabilityBridgeError) throw error;
                fail("INVALID_BRIDGE_REQUEST", "Capability request is not serializable.");
            }
        }

        async function authorize(capability) {
            const manager = await createPermissionManager();
            return manager.authorize(capability);
        }

        async function invoke(request, { signal } = {}) {
            if (!active) {
                fail("BRIDGE_CLOSED", "Capability Bridge is closed.");
            }
            validateEnvelope(request);
            const now = Date.now();
            if (now - requestWindowStarted >= 1000) {
                requestWindowStarted = now;
                requestCount = 0;
            }
            requestCount++;
            if (requestCount > MAX_REQUESTS_PER_SECOND) {
                fail("RATE_LIMITED", "Plugin capability rate limit exceeded.");
            }

            const { method, args } = request;
            if (method === "permissions.has") {
                if (!hasOnlyKeys(args, ["permission"])) {
                    fail(
                        "INVALID_CAPABILITY_ARGUMENTS",
                        "Permission queries require one permission name.",
                    );
                }
                if (!permissionManager.permissions.includes(args.permission)) {
                    fail(
                        "INVALID_CAPABILITY_ARGUMENTS",
                        "Permission query is not supported.",
                    );
                }
                const manager = await createPermissionManager();
                return manager.hasPermission(args.permission);
            }
            if (method === "permission.authorize") {
                if (!hasOnlyKeys(args, ["capability"])) {
                    fail(
                        "INVALID_CAPABILITY_ARGUMENTS",
                        "Capability authorization requires one capability name.",
                    );
                }
                return authorize(args.capability);
            }

            const capability = methodCapabilities[method];
            if (
                !Object.prototype.hasOwnProperty.call(methodCapabilities, method)
            ) {
                const manager = await createPermissionManager();
                manager.authorize(method);
                fail(
                    "UNSUPPORTED_CAPABILITY",
                    `Capability method "${method}" is not supported.`,
                );
            }
            const manager = await createPermissionManager();
            manager.authorize(capability);

            if (method === "ui.toast") {
                if (
                    !hasOnlyKeys(args, ["message"]) ||
                    typeof args.message !== "string" ||
                    args.message.length > 500
                ) {
                    fail(
                        "INVALID_CAPABILITY_ARGUMENTS",
                        "Toast message must be a string no longer than 500 characters.",
                    );
                }
                return actions[method]({ message: args.message });
            }
            if (method === "routes.navigate") {
                if (
                    !hasOnlyKeys(args, ["routePath"]) ||
                    typeof args.routePath !== "string" ||
                    args.routePath.length > 100 ||
                    !/^[a-z0-9][a-z0-9/_-]*$/.test(args.routePath)
                ) {
                    fail(
                        "INVALID_CAPABILITY_ARGUMENTS",
                        "Plugin route path is invalid.",
                    );
                }
                return actions[method]({ routePath: args.routePath });
            }
            if (method === "i18n.translate") {
                if (
                    !hasOnlyKeys(args, ["key"], ["fallback"]) ||
                    typeof args.key !== "string" ||
                    !/^[a-z0-9._-]{1,128}$/i.test(args.key) ||
                    (args.fallback !== undefined &&
                        (typeof args.fallback !== "string" ||
                            args.fallback.length > 512))
                ) {
                    fail(
                        "INVALID_CAPABILITY_ARGUMENTS",
                        "Translation request is invalid.",
                    );
                }
                return actions[method]({
                    key: args.key,
                    fallback: args.fallback,
                });
            }
            if (method === "network.fetch") {
                const requestArgs = validateNetworkRequest(args, resolvedBaseUrl);
                return actions[method](requestArgs, signal);
            }
            if (method === "storage.read") {
                if (!hasOnlyKeys(args, ["key"])) {
                    fail(
                        "INVALID_CAPABILITY_ARGUMENTS",
                        "Storage reads require one key.",
                    );
                }
                validateStorageKey(args.key);
                return actions[method](pluginId, { key: args.key });
            }
            if (method === "storage.write") {
                if (!hasOnlyKeys(args, ["key", "value"])) {
                    fail(
                        "INVALID_CAPABILITY_ARGUMENTS",
                        "Storage writes require a key and JSON value.",
                    );
                }
                validateStorageKey(args.key);
                let serialized;
                try {
                    serialized = JSON.stringify(args.value);
                } catch {
                    fail(
                        "INVALID_CAPABILITY_ARGUMENTS",
                        "Storage value must be JSON serializable.",
                    );
                }
                if (
                    typeof serialized !== "string" ||
                    serialized.length > MAX_STORAGE_VALUE_LENGTH
                ) {
                    fail(
                        "INVALID_CAPABILITY_ARGUMENTS",
                        "Storage value exceeds the allowed size.",
                    );
                }
                return actions[method](pluginId, {
                    key: args.key,
                    value: JSON.parse(serialized),
                });
            }
            fail("UNSUPPORTED_CAPABILITY", `Capability method "${method}" is unavailable.`);
        }

        return Object.freeze({
            invoke,
            close() {
                active = false;
            },
        });
    }

    return Object.freeze({
        create,
        PluginCapabilityBridgeError,
    });
});
