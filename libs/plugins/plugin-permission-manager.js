(function (root, factory) {
    const manager = factory();
    if (typeof module !== "undefined" && module.exports) {
        module.exports = manager;
    } else {
        root.PluginPermissionManager = manager;
    }
})(globalThis, function () {
    "use strict";

    const CAPABILITIES = Object.freeze({
        "ui.events": "ui",
        "ui.timers": "ui",
        "ui.toast": "ui",
        "routes.navigate": "routes",
        "routes.register": "routes",
        "i18n.translate": "i18n",
        "i18n.locale.read": "i18n",
        "network.fetch": "network",
        "storage.read": "storage",
        "storage.write": "storage",
        "override.register": "override",
    });
    const PERMISSIONS = Object.freeze([...new Set(Object.values(CAPABILITIES))]);

    class PluginPermissionError extends Error {
        constructor(code, message, details = {}) {
            super(message);
            this.name = "PluginPermissionError";
            this.code = code;
            this.pluginId = details.pluginId || "";
            this.capability = details.capability || "";
            this.permission = details.permission || "";
        }
    }

    function normalizePermissions(value) {
        return Array.isArray(value)
            ? [...new Set(value.filter((permission) => typeof permission === "string"))]
            : [];
    }

    function createPluginPermissionManager({
        pluginId,
        declaredPermissions,
        grantedPermissions,
        getGrantedPermissions,
        supportedCapabilities,
        onDenied,
    } = {}) {
        const declared = new Set(normalizePermissions(declaredPermissions));
        const readGranted =
            typeof getGrantedPermissions === "function"
                ? getGrantedPermissions
                : () => grantedPermissions;
        const supported = new Set(
            supportedCapabilities === undefined
                ? Object.keys(CAPABILITIES)
                : normalizePermissions(supportedCapabilities),
        );

        function deny(code, message, capability = "", permission = "") {
            const error = new PluginPermissionError(code, message, {
                pluginId,
                capability,
                permission,
            });
            if (typeof onDenied === "function") {
                onDenied(error);
            }
            throw error;
        }

        function currentGranted(capability, permission) {
            try {
                return normalizePermissions(readGranted());
            } catch (error) {
                return deny(
                    "PERMISSION_STATE_UNAVAILABLE",
                    `Unable to verify permission state for plugin "${pluginId}".`,
                    capability,
                    permission,
                );
            }
        }

        function snapshot() {
            const granted = currentGranted();
            const effective = PERMISSIONS.filter(
                (permission) =>
                    declared.has(permission) &&
                    granted.includes(permission) &&
                    Object.entries(CAPABILITIES).some(
                        ([capability, required]) =>
                            required === permission && supported.has(capability),
                    ),
            );
            return Object.freeze({
                declared: Object.freeze([...declared]),
                granted: Object.freeze(granted),
                effective: Object.freeze(effective),
            });
        }

        function authorize(capability) {
            if (
                typeof capability !== "string" ||
                !Object.prototype.hasOwnProperty.call(CAPABILITIES, capability)
            ) {
                return deny(
                    "UNSUPPORTED_CAPABILITY",
                    `Capability "${String(capability)}" is not supported.`,
                    String(capability),
                );
            }

            const permission = CAPABILITIES[capability];
            if (!supported.has(capability)) {
                return deny(
                    "CAPABILITY_UNAVAILABLE",
                    `Capability "${capability}" is unavailable on this platform.`,
                    capability,
                    permission,
                );
            }
            if (!declared.has(permission)) {
                return deny(
                    "PERMISSION_NOT_DECLARED",
                    `Plugin "${pluginId}" did not declare the "${permission}" permission required by "${capability}".`,
                    capability,
                    permission,
                );
            }
            if (!currentGranted(capability, permission).includes(permission)) {
                return deny(
                    "PERMISSION_NOT_GRANTED",
                    `Plugin "${pluginId}" has not been granted the "${permission}" permission required by "${capability}".`,
                    capability,
                    permission,
                );
            }
            return true;
        }

        function hasPermission(permission) {
            return snapshot().effective.includes(permission);
        }

        return Object.freeze({
            authorize,
            hasPermission,
            snapshot,
        });
    }

    return Object.freeze({
        create: createPluginPermissionManager,
        PluginPermissionError,
        capabilities: CAPABILITIES,
        permissions: PERMISSIONS,
    });
});
