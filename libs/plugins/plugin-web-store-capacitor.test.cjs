"use strict";

const assert = require("node:assert/strict");
const { readFile } = require("node:fs/promises");
const path = require("node:path");
const test = require("node:test");
const JSZip = require("../epub/jszip.min.js");
const createPluginCore = require("./plugin-core");
const PluginWebStore = require("./plugin-web-store");

test("Capacitor seeds and loads bundled addons before mirroring installed plugins", async () => {
    const files = new Map([
        [
            "addons/custom/manual/META.json",
            new TextEncoder().encode(
                JSON.stringify({
                    id_plugin: "manual",
                    name: "Manual",
                    version: "1.0.0",
                    desc: "",
                    runtime: "sandbox-worker-v1",
                    dependencies: {},
                    permissions: [],
                    entry: "index.js",
                }),
            ),
        ],
        [
            "addons/custom/manual/index.js",
            new TextEncoder().encode("self.activate = async () => {};"),
        ],
    ]);
    const directories = new Set([
        "",
        "addons",
        "addons/custom",
        "addons/custom/manual",
    ]);
    const pathOf = (path) => path.replace(/\/+$/, "");
    const ensureDirectories = (path) => {
        let current = "";
        for (const part of path.split("/")) {
            current = current ? `${current}/${part}` : part;
            directories.add(current);
        }
    };
    let selectedDirectory = null;
    let sdkInt = 35;
    const nativeDirectory = {
        pickDirectory: async () => {
            selectedDirectory = { uri: "content://documents/tree/plugin-root" };
            return selectedDirectory;
        },
        getAndroidSdkInt: async () => ({ sdkInt }),
        getSelectedDirectory: async () => selectedDirectory,
        stat: async ({ path: rawPath }) => {
            const path = pathOf(rawPath);
            if (directories.has(path)) return { exists: true, kind: "directory" };
            if (files.has(path)) return { exists: true, kind: "file" };
            return { exists: false };
        },
        listDirectory: async ({ path: rawPath }) => {
            const path = pathOf(rawPath);
            const entries = [];
            for (const directory of directories) {
                if (directory.startsWith(`${path}/`)) {
                    const relative = directory.slice(path.length + 1);
                    if (relative && !relative.includes("/")) {
                        entries.push({ name: relative, kind: "directory" });
                    }
                }
            }
            for (const filePath of files.keys()) {
                if (filePath.startsWith(`${path}/`)) {
                    const relative = filePath.slice(path.length + 1);
                    if (relative && !relative.includes("/")) {
                        entries.push({ name: relative, kind: "file" });
                    }
                }
            }
            return { entries };
        },
        mkdir: async ({ path }) => {
            ensureDirectories(path);
        },
        readFile: async ({ path }) => ({
            data: Buffer.from(files.get(path)).toString("base64"),
        }),
        writeFile: async ({ path, data }) => {
            const parent = path.slice(0, path.lastIndexOf("/"));
            ensureDirectories(parent);
            files.set(path, new Uint8Array(Buffer.from(data, "base64")));
        },
        deleteEntry: async ({ path }) => {
            files.delete(path);
            directories.delete(path);
        },
    };
    const makeEntry = (bytes) => ({
        _data: { uncompressedSize: bytes.byteLength },
        async: async () => bytes,
    });
    const makePlan = (id) => {
        const metadataBytes = new TextEncoder().encode(
            JSON.stringify({
                id_plugin: id,
                name: id,
                version: "1.0.0",
                desc: "",
                runtime: "sandbox-worker-v1",
                dependencies: {},
                permissions: [],
                entry: "index.js",
            }),
        );
        const scriptBytes = new TextEncoder().encode(
            "self.activate = async () => {};",
        );
        const emptyBytes = new Uint8Array();
        return {
            id_plugin: id,
            name: id,
            version: "1.0.0",
            desc: "",
            runtime: "sandbox-worker-v1",
            dependencies: {},
            optionalDependencies: {},
            permissions: [],
            entry: "index.js",
            entryTarget: `addons/custom/${id}/index.js`,
            installedFiles: [
                `addons/custom/${id}/META.json`,
                `addons/custom/${id}/index.js`,
                `addons/custom/${id}/empty.bin`,
            ],
            installedDirectories: [`addons/custom/${id}`],
            files: [
                {
                    target: `addons/custom/${id}/META.json`,
                    sourcePath: "META.json",
                    entry: makeEntry(metadataBytes),
                },
                {
                    target: `addons/custom/${id}/index.js`,
                    sourcePath: "index.js",
                    entry: makeEntry(scriptBytes),
                },
                {
                    target: `addons/custom/${id}/empty.bin`,
                    sourcePath: "empty.bin",
                    entry: makeEntry(emptyBytes),
                },
            ],
        };
    };
    const plans = [makePlan("installed"), makePlan("legacy")];
    const core = {
        ...createPluginCore({
            JSZip,
            semver: { valid: (version) => version },
        }),
        planArchive: async () => plans.shift(),
    };
    const exportedFiles = [];
    const store = PluginWebStore.create({
        PluginCore: () => core,
        nativeDirectory,
        document: { baseURI: "https://app.example/index.html" },
        fetch: async (url) => {
            const pathname = new URL(url).pathname;
            assert.ok(pathname.startsWith("/addons/"));
            const relativePath = decodeURIComponent(
                pathname.slice("/addons/".length),
            );
            const source = await readFile(
                path.join(
                    __dirname,
                    "..",
                    "..",
                    "addons",
                    ...relativePath.split("/"),
                ),
            );
            const bytes = Uint8Array.from(source);
            return {
                ok: true,
                status: 200,
                arrayBuffer: async () => bytes.buffer,
            };
        },
        confirm: async () => true,
        fileSharer: {
            save: async (file) => {
                assert.ok(files.has("addons/custom/installed/index.js"));
                exportedFiles.push(file);
                return { uri: `content://downloads/${file.filename}` };
            },
        },
        pickZip: async () => ({
            size: 1,
            arrayBuffer: async () => new ArrayBuffer(1),
        }),
    });

    assert.equal(await store.selectDirectory(), true);
    for (const directory of [
        "configuration",
        "converter",
        "creator",
        "custom",
        "ereader",
        "i18n",
        "info",
        "infoeditor",
        "mdt",
        "override",
        "parser",
        "routes",
    ]) {
        assert.ok(directories.has(`addons/${directory}`));
    }
    for (const relativePath of [
        "custom/hello_world/META.json",
        "custom/hello_world/app.js",
        "custom/hello_world/index.html",
        "i18n/hello_world/locale/en.json",
        "i18n/hello_world/locale/vi.json",
        "i18n/i18n.js",
        "override/override.bridge.js",
        "override/override.js",
        "routes/hello_world/route.js",
    ]) {
        assert.ok(files.has(`addons/${relativePath}`));
    }
    for (const relativePath of [
        "override/override.js",
        "override/override.bridge.js",
    ]) {
        const source = await readFile(
            path.join(__dirname, "..", "..", "addons", ...relativePath.split("/")),
        );
        assert.deepEqual(
            Buffer.from(files.get(`addons/${relativePath}`)),
            source,
        );
    }
    const records = await store.list();
    assert.equal(records.length, 2);
    const manual = records.find((record) => record.id_plugin === "manual");
    const sample = records.find((record) => record.id_plugin === "hello_world");
    assert.equal(manual.manuallyPlaced, true);
    assert.ok(sample);
    assert.notEqual(sample.state, "ERROR");
    assert.equal(sample.activationApproved, false);
    assert.equal(sample.entryTarget, "addons/custom/hello_world/app.js");
    assert.equal(sample.uiTarget, "addons/custom/hello_world/index.html");
    assert.equal(sample.routeTarget, "addons/routes/hello_world/route.js");
    assert.deepEqual(sample.localeFiles, [
        "addons/i18n/hello_world/locale/en.json",
        "addons/i18n/hello_world/locale/vi.json",
    ]);
    for (const localePath of sample.localeFiles) {
        JSON.parse(Buffer.from(files.get(localePath)).toString("utf8"));
    }
    assert.match(
        Buffer.from(files.get("addons/routes/hello_world/route.js")).toString(
            "utf8",
        ),
        /export function register/,
    );
    assert.ok(files.has("addons/info/manual.json"));
    assert.ok(files.has("addons/info/hello_world.json"));

    const enablePlan = await store.planEnable("hello_world");
    assert.deepEqual(
        enablePlan.map((record) => record.id_plugin),
        ["hello_world"],
    );
    await store.setState("hello_world", "LOADING");
    assert.match(
        await store.readEntry("hello_world"),
        /self\.activate = async function \(api\)/,
    );

    const installed = await store.install();
    assert.equal(installed.id_plugin, "installed");
    assert.equal(exportedFiles.length, 4);
    assert.deepEqual(
        exportedFiles.map(({ filename, android }) => [
            android.relativePath,
            filename,
        ]),
        [
            ["Download/addons/custom/installed", "META.json"],
            ["Download/addons/custom/installed", "index.js"],
            ["Download/addons/custom/installed", "empty.bin"],
            ["Download/addons/info", "installed.json"],
        ],
    );
    assert.equal(
        exportedFiles[2].base64Data,
        "data:application/octet-stream;base64,",
    );

    sdkInt = 28;
    await assert.rejects(
        store.install(),
        /Plugin "legacy" was installed, but exporting its addons folder tree to Downloads requires Android 10 or later/,
    );
    assert.ok(files.has("addons/custom/legacy/index.js"));
    assert.equal(exportedFiles.length, 4);
});
