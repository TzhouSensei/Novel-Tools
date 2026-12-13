const inactiveSession = Object.freeze({
    loaded: false,
    unload: async () => {},
    reload: async () => inactiveSession,
});

export function createPluginBridge() {
    return Object.freeze({
        connect: async (moduleUrl) =>
            Object.freeze({
                ...inactiveSession,
                moduleUrl: String(moduleUrl || ""),
            }),
    });
}

export const pluginBridge = createPluginBridge();
