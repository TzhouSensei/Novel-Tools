"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const test = require("node:test");
const PluginWebStore = require("./plugin-web-store");

const loaderSource = fs.readFileSync(
    path.join(__dirname, "plugin.loader.js"),
    "utf8",
);

test("Capacitor uses PluginWebStore, unlocks Plugin Mode, and starts stored plugins", async () => {
    const locks = [];
    const calls = [];
    const documentListeners = [];
    let pluginModeListener;
    let pluginHomeRenderListener;
    let pluginModeEnabled = false;
    let storeCreated = 0;
    let sandboxStarted = 0;
    const lockRequests = [];
    const folderButton = { hidden: false };
    const record = {
        id_plugin: "hello_world",
        name: "Hello World",
        version: "1.0.0",
        desc: "",
        runtime: "sandbox-worker-v1",
        dependencies: {},
        permissions: [],
        grantedPermissions: [],
        localeFiles: [],
        installedFiles: [],
        enabled: true,
        state: "ENABLED",
        activationApproved: true,
    };
    const store = {
        list: async () => {
            calls.push("list");
            return [record];
        },
        enabledPlan: async () => ({ order: ["hello_world"], errors: {} }),
        setState: async (_id, state) => {
            calls.push(`state:${state}`);
            record.state = state;
        },
        readEntry: async (id) => {
            calls.push(`readEntry:${id}`);
            return "self.activate = async () => {};";
        },
        selectDirectory: async () => {
            calls.push("selectDirectory");
        },
        install: async () => {
            calls.push("install");
        },
    };
    const document = {
        readyState: "complete",
        baseURI: "capacitor://localhost/index.html",
        querySelector(selector) {
            if (selector === "#plugin-zone .plugin-folder") return folderButton;
            return null;
        },
        addEventListener(_type, listener) {
            documentListeners.push(listener);
        },
    };
    const window = {
        Capacitor: {
            isNativePlatform: () => true,
            Plugins: { PluginDirectory: { pickDirectory: async () => ({}) } },
        },
        PluginPermissionManager: {},
        PluginCapabilityBridge: {
            create: () => ({ close() {}, invoke: async () => undefined }),
        },
        PluginSandbox: {
            incompatibilityReason: () => "",
            create: () => ({
                start: async () => {
                    sandboxStarted += 1;
                },
                stop: async () => {},
                dispatch: async () => {},
            }),
        },
        PluginCore: {},
        JSZip: {},
        PluginWebStore: {
            create: () => {
                storeCreated += 1;
                return store;
            },
            isLockFilePresent: (fetcher, baseUrl) =>
                PluginWebStore.isLockFilePresent(fetcher, baseUrl),
        },
        fetch: async (url) => {
            lockRequests.push(url);
            return { status: 404, ok: false };
        },
        spaTool: {
            setPluginModeLocked: (locked) => locks.push(locked),
            isPluginModeEnabled: () => pluginModeEnabled,
            toast() {},
        },
        addEventListener(type, listener) {
            if (type === "plugin-mode-enabled") pluginModeListener = listener;
            if (type === "plugin-home-render") pluginHomeRenderListener = listener;
        },
    };

    vm.runInNewContext(loaderSource, {
        window,
        document,
        location: { href: "capacitor://localhost/index.html" },
        URL,
        console: { error() {}, warn() {} },
    });
    await new Promise((resolve) => setImmediate(resolve));

    assert.equal(storeCreated, 1);
    assert.deepEqual(locks, [false]);
    assert.deepEqual(lockRequests, ["capacitor://localhost/addons/lock.json"]);
    pluginHomeRenderListener();
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(folderButton.hidden, false);

    pluginModeEnabled = true;
    pluginModeListener();
    await new Promise((resolve) => setImmediate(resolve));

    assert.ok(calls.includes("readEntry:hello_world"));
    assert.ok(calls.includes("state:LOADED"));
    assert.equal(sandboxStarted, 1);
    assert.equal(calls.includes("showDirectoryPicker"), false);
    await documentListeners[1]({
        target: {
            closest: (selector) =>
                selector === "#plugin-zone .add-plugin" ? {} : null,
        },
        preventDefault() {},
        stopPropagation() {},
    });
    assert.ok(calls.includes("install"));
    await documentListeners[0]({
        target: {
            closest: (selector) =>
                selector === "#plugin-zone button[data-plugin-action]"
                    ? { disabled: false, dataset: { pluginAction: "select-folder" } }
                    : null,
        },
        preventDefault() {},
        stopPropagation() {},
    });
    assert.ok(calls.includes("selectDirectory"));
    assert.equal(documentListeners.length, 2);
});
