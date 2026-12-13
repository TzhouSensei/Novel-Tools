"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const test = require("node:test");
const PluginCapabilityBridge = require("./plugin-capability-bridge");

const loaderSource = fs.readFileSync(
    path.join(__dirname, "plugin.loader.js"),
    "utf8",
);
const realSetTimeout = globalThis.setTimeout;

function response(status = 200, body = "") {
    return {
        ok: status >= 200 && status < 300,
        status,
        statusText: status === 200 ? "OK" : "Unavailable",
        headers: { get: () => null },
        body: null,
        text: async () => body,
    };
}

async function createHarness({
    fetchImpl = async () => response(),
    sandboxStart,
    lockCheck = async () => false,
    online = true,
    timeout = (callback, delay) => realSetTimeout(callback, delay > 2000 ? 50 : 0),
} = {}) {
    const record = {
        id_plugin: "sample",
        name: "Sample",
        version: "1.0.0",
        desc: "",
        runtime: "sandbox-worker-v1",
        entryTarget: "addons/sample/main.js",
        dependencies: {},
        permissions: [],
        grantedPermissions: [],
        localeFiles: [],
        installedFiles: [],
        enabled: true,
        state: "ENABLED",
        activationApproved: true,
    };
    const states = [];
    const events = [];
    let actions;
    const store = {
        list: async () => [record],
        enabledPlan: async () => ({ order: ["sample"], errors: {} }),
        setState: async (_id, state, error = "") => {
            states.push({ state, error });
            record.state = state;
            record.error = error;
            if (state === "ERROR" || state === "DISABLED") record.enabled = false;
        },
        readEntry: async () => "self.activate = async () => {};",
    };
    const window = {
        api: { plugins: store },
        fetch: fetchImpl,
        PluginPermissionManager: {},
        PluginCapabilityBridge: {
            create: ({ actions: registeredActions }) => {
                actions = registeredActions;
                return { close() {}, invoke: async () => undefined };
            },
        },
        PluginSandbox: {
            incompatibilityReason: () => "",
            create: (options) => ({
                start: async () => {
                    if (sandboxStart) await sandboxStart(options);
                },
                stop: async () => {},
                dispatch: async () => {},
            }),
        },
        PluginWebStore: { isLockFilePresent: lockCheck },
        spaTool: {
            setPluginModeLocked() {},
            isPluginModeEnabled: () => true,
            toast() {},
        },
        addEventListener() {},
        dispatchEvent: (event) => events.push(event),
    };
    const document = {
        readyState: "complete",
        baseURI: "https://app.example/index.html",
        querySelector: () => null,
        addEventListener() {},
    };
    vm.runInNewContext(loaderSource, {
        window,
        document,
        location: { href: document.baseURI },
        navigator: { onLine: online },
        URL,
        AbortController,
        TextEncoder,
        TextDecoder,
        CustomEvent: class CustomEvent {
            constructor(type, options) {
                this.type = type;
                this.detail = options.detail;
            }
        },
        setTimeout: timeout,
        clearTimeout: globalThis.clearTimeout,
        console: { error() {}, warn() {} },
    });
    for (let index = 0; index < 5; index++) {
        await new Promise((resolve) => setImmediate(resolve));
    }
    return { actions, events, record, states, window };
}

function fetchRequest(method = "GET") {
    return {
        url: "https://api.example/data",
        options: { method, headers: {}, credentials: "omit", redirect: "error", cache: "no-store" },
    };
}

test("plugin fetch aborts a hung request with AbortController", async () => {
    let calls = 0;
    const harness = await createHarness({
        fetchImpl: (_url, options) => {
            calls++;
            return new Promise((_resolve, reject) => {
                options.signal.addEventListener(
                    "abort",
                    () => reject(Object.assign(new Error("aborted"), { name: "AbortError" })),
                    { once: true },
                );
            });
        },
    });

    await assert.rejects(
        harness.actions["network.fetch"](fetchRequest()),
        (error) => error.code === "NETWORK_ERROR" && error.attempts >= 1,
    );
    assert.ok(calls >= 1);
});

test("plugin fetch honors a caller-provided AbortSignal without retrying", async () => {
    let calls = 0;
    const harness = await createHarness({
        fetchImpl: (_url, options) => {
            calls++;
            return new Promise((_resolve, reject) => {
                options.signal.addEventListener(
                    "abort",
                    () => reject(Object.assign(new Error("aborted"), { name: "AbortError" })),
                    { once: true },
                );
            });
        },
    });
    const controller = new AbortController();
    const request = harness.actions["network.fetch"](
        fetchRequest(),
        controller.signal,
    );
    controller.abort();

    await assert.rejects(request, (error) => error.code === "NETWORK_ERROR");
    assert.equal(calls, 1);
});

test("plugin fetch signal reaches the host network action", async () => {
    let receivedSignal;
    const bridge = PluginCapabilityBridge.create({
        pluginId: "sample",
        declaredPermissions: ["network"],
        grantedPermissions: ["network"],
        getGrantedPermissions: async () => ["network"],
        baseUrl: "https://app.example/",
        actions: {
            "network.fetch": (_request, signal) => {
                receivedSignal = signal;
                return true;
            },
        },
    });
    const controller = new AbortController();
    await bridge.invoke(
        {
            method: "network.fetch",
            args: { resource: "https://api.example/data" },
        },
        { signal: controller.signal },
    );
    assert.equal(receivedSignal, controller.signal);
});

test("GET and HEAD retry transient HTTP statuses and network errors", async () => {
    for (const method of ["GET", "HEAD"]) {
        let calls = 0;
        const harness = await createHarness({
            fetchImpl: async () => (++calls < 3 ? response(calls === 1 ? 503 : 429) : response()),
        });
        const result = await harness.actions["network.fetch"](fetchRequest(method));
        assert.equal(result.ok, true);
        assert.equal(calls, 3);
    }

    let networkCalls = 0;
    const networkHarness = await createHarness({
        fetchImpl: async () => {
            if (networkCalls++ === 0) throw new TypeError("Failed to fetch");
            return response();
        },
    });
    assert.equal(
        (await networkHarness.actions["network.fetch"](fetchRequest())).ok,
        true,
    );
    assert.equal(networkCalls, 2);

    const offlineHarness = await createHarness({
        online: false,
        fetchImpl: async () => {
            throw new TypeError("Failed to fetch");
        },
    });
    await assert.rejects(
        offlineHarness.actions["network.fetch"](fetchRequest()),
        (error) => error.code === "NETWORK_ERROR",
    );
});

test("POST does not retry network or HTTP failures", async () => {
    for (const [failure, expectedCode] of [
        [
            async () => {
                throw new TypeError("Failed to fetch");
            },
            "CORS_OR_BLOCKED_ERROR",
        ],
        [async () => response(503), "HTTP_ERROR"],
    ]) {
        let calls = 0;
        const harness = await createHarness({
            fetchImpl: async (...args) => {
                calls++;
                return failure(...args);
            },
        });
        await assert.rejects(
            harness.actions["network.fetch"](fetchRequest("POST")),
            (error) =>
                error.code === expectedCode &&
                (expectedCode !== "HTTP_ERROR" || error.status === 503),
        );
        assert.equal(calls, 1);
    }
});

test("network failure degrades plugin state without disabling it", async () => {
    const harness = await createHarness({
        sandboxStart: async ({ onNetworkUnavailable }) => {
            onNetworkUnavailable(
                Object.assign(new Error("temporary network outage"), {
                    code: "NETWORK_ERROR",
                }),
            );
        },
    });

    assert.equal(harness.record.state, "NETWORK_UNAVAILABLE");
    assert.equal(harness.record.enabled, true);
    assert.match(harness.record.error, /temporary network outage/);
    assert.equal(
        harness.states.some(({ state }) => state === "ERROR"),
        false,
    );
});

test("plugin fetch preserves the 128 KB response limit", async () => {
    const accepted = await createHarness({
        fetchImpl: async () => response(200, "x".repeat(128 * 1024)),
    });
    assert.equal(
        (await accepted.actions["network.fetch"](fetchRequest())).body.length,
        128 * 1024,
    );

    const rejected = await createHarness({
        fetchImpl: async () => response(200, "x".repeat(128 * 1024 + 1)),
    });
    await assert.rejects(
        rejected.actions["network.fetch"](fetchRequest()),
        (error) => error.code === "PAYLOAD_TOO_LARGE",
    );
});

test("lock-file check exposes a coded retry callback to the UI", async () => {
    let checks = 0;
    const harness = await createHarness({
        lockCheck: async () => {
            if (checks++ === 0) throw new Error("temporary connection failure");
            return false;
        },
    });
    const lockEvent = harness.events.find(
        (event) => event.type === "plugin-lock-check-error",
    );

    assert.equal(lockEvent.detail.code, "PLUGIN_LOCK_CHECK_FAILED");
    assert.match(lockEvent.detail.message, /addons\/lock\.json/);
    assert.equal(typeof lockEvent.detail.retry, "function");
    assert.equal(
        harness.window.PluginLoader.lockError.code,
        lockEvent.detail.code,
    );
    assert.equal(
        harness.window.PluginLoader.lockError.retry,
        lockEvent.detail.retry,
    );
    await lockEvent.detail.retry();
    assert.equal(checks, 2);
    assert.equal(harness.window.PluginLoader.lockError, null);
});