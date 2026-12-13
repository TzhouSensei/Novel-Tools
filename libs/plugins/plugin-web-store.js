(function (root, factory) {
    const store = factory();
    if (typeof module !== "undefined" && module.exports) {
        module.exports = store;
    } else {
        root.PluginWebStore = store;
    }
})(globalThis, function () {
    "use strict";

    const DIRECTORY_DB_NAME = "noveltools-plugin-store";
    const DIRECTORY_STORE_NAME = "handles";
    const DIRECTORY_HANDLE_KEY = "plugins";
    const MAX_DATA_BYTES = 5 * 1024 * 1024;
    const APP_FOLDERS = new Set([
        "converter",
        "creator",
        "ereader",
        "infoeditor",
        "mdt",
    ]);
    const ADDON_STORAGE_DIRECTORIES = [
        "configuration",
        ...APP_FOLDERS,
        "custom",
        "i18n",
        "info",
        "override",
        "parser",
        "routes",
    ];
    const BUNDLED_ADDON_ASSETS = [
        "custom/hello_world/META.json",
        "custom/hello_world/app.js",
        "custom/hello_world/index.html",
        "i18n/hello_world/locale/en.json",
        "i18n/hello_world/locale/vi.json",
        "i18n/i18n.js",
        "override/override.bridge.js",
        "override/override.js",
        "routes/hello_world/route.js",
    ];

    function parseVersion(value) {
        if (typeof value !== "string") return null;
        const match =
            /^(?:v)?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/.exec(
                value.trim(),
            );
        if (!match) return null;
        return {
            major: Number(match[1]),
            minor: Number(match[2]),
            patch: Number(match[3]),
            prerelease: match[4] ? match[4].split(".") : [],
        };
    }

    function compareVersions(left, right) {
        for (const key of ["major", "minor", "patch"]) {
            if (left[key] !== right[key]) return left[key] < right[key] ? -1 : 1;
        }
        if (!left.prerelease.length || !right.prerelease.length) {
            if (left.prerelease.length === right.prerelease.length) return 0;
            return left.prerelease.length ? -1 : 1;
        }
        const count = Math.max(left.prerelease.length, right.prerelease.length);
        for (let index = 0; index < count; index++) {
            const a = left.prerelease[index];
            const b = right.prerelease[index];
            if (a === undefined || b === undefined) {
                if (a === b) return 0;
                return a === undefined ? -1 : 1;
            }
            if (a === b) continue;
            const aNumeric = /^\d+$/.test(a);
            const bNumeric = /^\d+$/.test(b);
            if (aNumeric && bNumeric) {
                return Number(a) < Number(b) ? -1 : 1;
            }
            if (aNumeric !== bNumeric) return aNumeric ? -1 : 1;
            return a < b ? -1 : 1;
        }
        return 0;
    }

    function parsePartialVersion(value) {
        const match =
            /^(?:v)?(0|[1-9]\d*|x|X|\*)(?:\.(0|[1-9]\d*|x|X|\*))?(?:\.(0|[1-9]\d*|x|X|\*))?(?:-([0-9A-Za-z.-]+))?$/.exec(
                value,
            );
        if (!match) return null;
        const raw = match.slice(1, 4);
        const count = raw.filter((part) => part !== undefined).length;
        const wildcardIndex = raw.findIndex(
            (part) => part === "x" || part === "X" || part === "*",
        );
        if (wildcardIndex >= 0 && raw.slice(wildcardIndex).some((part) =>
            part !== undefined && part !== "x" && part !== "X" && part !== "*",
        )) {
            return null;
        }
        const precision = wildcardIndex >= 0 ? wildcardIndex : count;
        return {
            precision,
            version: {
                major: Number(raw[0]) || 0,
                minor: Number(raw[1]) || 0,
                patch: Number(raw[2]) || 0,
                prerelease: match[4] ? match[4].split(".") : [],
            },
        };
    }

    function rangePredicate(token) {
        if (token === "*" || /^[xX]$/.test(token)) return () => true;
        const match = /^(<=|>=|<|>|=|\^|~)?(.*)$/.exec(token);
        const operator = match[1] || "";
        const partial = parsePartialVersion(match[2]);
        if (!partial) return null;
        const { version, precision } = partial;
        if (!precision) return () => true;
        if (operator === "^" || operator === "~") {
            const upper = { ...version, prerelease: [] };
            if (operator === "^") {
                if (version.major > 0) upper.major += 1;
                else if (version.minor > 0) upper.minor += 1;
                else upper.patch += 1;
            } else if (precision === 1) {
                upper.major += 1;
            } else {
                upper.minor += 1;
            }
            upper.minor = operator === "^" && version.major > 0 ? 0 : upper.minor;
            upper.patch =
                (operator === "^" && (version.major > 0 || version.minor > 0)) ||
                operator === "~"
                    ? 0
                    : upper.patch;
            return (candidate) =>
                compareVersions(candidate, version) >= 0 &&
                compareVersions(candidate, upper) < 0;
        }
        if (precision < 3 && !operator) {
            const upper = { ...version, prerelease: [] };
            if (precision === 1) upper.major += 1;
            else upper.minor += 1;
            if (precision === 1) upper.minor = 0;
            upper.patch = 0;
            return (candidate) =>
                compareVersions(candidate, version) >= 0 &&
                compareVersions(candidate, upper) < 0;
        }
        const comparison = compareVersions;
        if (operator === ">=") return (candidate) => comparison(candidate, version) >= 0;
        if (operator === ">") return (candidate) => comparison(candidate, version) > 0;
        if (operator === "<=") return (candidate) => comparison(candidate, version) <= 0;
        if (operator === "<") return (candidate) => comparison(candidate, version) < 0;
        return (candidate) => comparison(candidate, version) === 0;
    }

    function parseRange(range) {
        if (typeof range !== "string" || !range.trim()) return null;
        const alternatives = range.split("||").map((part) => part.trim());
        const parsed = [];
        for (const alternative of alternatives) {
            if (!alternative) return null;
            const tokens = alternative.split(/\s+/).filter(Boolean);
            if (tokens.some((token) => !rangePredicate(token))) return null;
            parsed.push(tokens.map(rangePredicate));
        }
        return parsed;
    }

    const semver = {
        valid: (value) => {
            const parsed = parseVersion(value);
            return parsed
                ? `${parsed.major}.${parsed.minor}.${parsed.patch}${parsed.prerelease.length ? `-${parsed.prerelease.join(".")}` : ""}`
                : null;
        },
        validRange: (range) => parseRange(range) ? range.trim() : null,
        satisfies: (version, range) => {
            const parsedVersion = parseVersion(version);
            const alternatives = parseRange(range);
            return !!(
                parsedVersion &&
                alternatives &&
                alternatives.some((predicates) =>
                    predicates.every((predicate) => predicate(parsedVersion)),
                )
            );
        },
    };

    function missing(error) {
        return error && error.name === "NotFoundError";
    }

    function create(options = {}) {
        const JSZip = options.JSZip || (typeof globalThis !== "undefined" && globalThis.JSZip);
        const createPluginCore =
            options.PluginCore ||
            (typeof globalThis !== "undefined" && globalThis.PluginCore);
        if (typeof createPluginCore !== "function") {
            throw new TypeError("Plugin Core is required for browser plugin storage.");
        }
        const core = createPluginCore({ JSZip, semver });
        const indexedDB = options.indexedDB || globalThis.indexedDB;
        const navigatorObject = options.navigator || globalThis.navigator;
        const documentObject = options.document || globalThis.document;
        const showDirectoryPicker =
            options.showDirectoryPicker ||
            (globalThis.window && globalThis.window.showDirectoryPicker
                ? globalThis.window.showDirectoryPicker.bind(globalThis.window)
                : null);
        const nativeDirectory =
            options.nativeDirectory ||
            (globalThis.window &&
                globalThis.window.Capacitor &&
                globalThis.window.Capacitor.Plugins &&
                globalThis.window.Capacitor.Plugins.PluginDirectory) ||
            null;
        const fileSharer =
            options.fileSharer ||
            (globalThis.window &&
                globalThis.window.Capacitor &&
                globalThis.window.Capacitor.Plugins &&
                globalThis.window.Capacitor.Plugins.FileSharer) ||
            null;
        const fetcher = options.fetch || globalThis.fetch;
        let selectedDirectory = options.rootHandle || null;
        let selectedNativeDirectory = null;
        let nativeDirectoryLoaded = false;
        let nativeStructureInitialized = false;
        const runtimeStates = new Map();
        let queue = Promise.resolve();

        function serialize(operation) {
            const result = queue.then(operation);
            queue = result.catch(() => {});
            return result;
        }

        function openDirectoryDatabase() {
            if (!indexedDB) {
                return Promise.reject(
                    new Error("IndexedDB is unavailable for saving the addons folder permission."),
                );
            }
            return new Promise((resolve, reject) => {
                const request = indexedDB.open(DIRECTORY_DB_NAME, 1);
                request.onupgradeneeded = () => {
                    if (!request.result.objectStoreNames.contains(DIRECTORY_STORE_NAME)) {
                        request.result.createObjectStore(DIRECTORY_STORE_NAME);
                    }
                };
                request.onsuccess = () => resolve(request.result);
                request.onerror = () => reject(request.error);
            });
        }

        async function readSavedDirectory() {
            if (!indexedDB) return null;
            const database = await openDirectoryDatabase();
            return new Promise((resolve, reject) => {
                const request = database
                    .transaction(DIRECTORY_STORE_NAME, "readonly")
                    .objectStore(DIRECTORY_STORE_NAME)
                    .get(DIRECTORY_HANDLE_KEY);
                request.onsuccess = () => {
                    database.close();
                    resolve(request.result || null);
                };
                request.onerror = () => {
                    database.close();
                    reject(request.error);
                };
            });
        }

        async function saveDirectory(handle) {
            const database = await openDirectoryDatabase();
            return new Promise((resolve, reject) => {
                const transaction = database.transaction(
                    DIRECTORY_STORE_NAME,
                    "readwrite",
                );
                transaction.objectStore(DIRECTORY_STORE_NAME).put(
                    handle,
                    DIRECTORY_HANDLE_KEY,
                );
                transaction.oncomplete = () => {
                    database.close();
                    resolve();
                };
                transaction.onerror = () => {
                    database.close();
                    reject(transaction.error);
                };
                transaction.onabort = () => {
                    database.close();
                    reject(transaction.error);
                };
            });
        }

        function nativePath(parent, name) {
            if (
                typeof name !== "string" ||
                !name ||
                name === "." ||
                name === ".." ||
                /[\\/\0]/.test(name)
            ) {
                throw new TypeError("Invalid plugin storage path.");
            }
            return parent ? `${parent}/${name}` : name;
        }

        function nativeMissing(path) {
            const error = new Error(`Plugin storage entry does not exist: ${path}`);
            error.name = "NotFoundError";
            return error;
        }

        function base64ToBytes(value) {
            const binary = globalThis.atob(value || "");
            const bytes = new Uint8Array(binary.length);
            for (let index = 0; index < binary.length; index++) {
                bytes[index] = binary.charCodeAt(index);
            }
            return bytes;
        }

        function bytesToBase64(bytes) {
            let binary = "";
            for (let offset = 0; offset < bytes.length; offset += 0x8000) {
                binary += String.fromCharCode.apply(
                    null,
                    bytes.subarray(offset, offset + 0x8000),
                );
            }
            return globalThis.btoa(binary);
        }

        function nativeFileHandle(path, name) {
            return {
                name: name,
                kind: "file",
                async getFile() {
                    const result = await nativeDirectory.readFile({ path: path });
                    return new Blob([base64ToBytes(result.data)]);
                },
                async createWritable() {
                    let contents = new Uint8Array();
                    let closed = false;
                    return {
                        async write(value) {
                            if (typeof value === "string") {
                                contents = new TextEncoder().encode(value);
                            } else if (value instanceof Blob) {
                                contents = new Uint8Array(await value.arrayBuffer());
                            } else if (value instanceof ArrayBuffer) {
                                contents = new Uint8Array(value);
                            } else if (ArrayBuffer.isView(value)) {
                                contents = new Uint8Array(
                                    value.buffer,
                                    value.byteOffset,
                                    value.byteLength,
                                );
                            } else {
                                throw new TypeError("Unsupported plugin file data.");
                            }
                        },
                        async close() {
                            if (closed) return;
                            await nativeDirectory.writeFile({
                                path: path,
                                data: bytesToBase64(contents),
                            });
                            closed = true;
                        },
                        async abort() {
                            contents = new Uint8Array();
                            closed = true;
                        },
                    };
                },
            };
        }

        function nativeDirectoryHandle(path, name = "") {
            return {
                name: name,
                kind: "directory",
                async getDirectoryHandle(childName, options = {}) {
                    const childPath = nativePath(path, childName);
                    if (options.create) {
                        await nativeDirectory.mkdir({ path: childPath });
                    } else {
                        const stat = await nativeDirectory.stat({ path: childPath });
                        if (!stat.exists) throw nativeMissing(childPath);
                        if (stat.kind !== "directory") {
                            throw new TypeError(`Not a directory: ${childPath}`);
                        }
                    }
                    return nativeDirectoryHandle(childPath, childName);
                },
                async getFileHandle(childName, options = {}) {
                    const childPath = nativePath(path, childName);
                    const stat = await nativeDirectory.stat({ path: childPath });
                    if (!stat.exists && !options.create) {
                        throw nativeMissing(childPath);
                    }
                    if (stat.exists && stat.kind !== "file") {
                        throw new TypeError(`Not a file: ${childPath}`);
                    }
                    return nativeFileHandle(childPath, childName);
                },
                async *values() {
                    const result = await nativeDirectory.listDirectory({ path: path });
                    for (const entry of result.entries || []) {
                        const childPath = nativePath(path, entry.name);
                        yield entry.kind === "directory"
                            ? nativeDirectoryHandle(childPath, entry.name)
                            : nativeFileHandle(childPath, entry.name);
                    }
                },
                async removeEntry(childName) {
                    await nativeDirectory.deleteEntry({
                        path: nativePath(path, childName),
                    });
                },
            };
        }

        async function getSavedNativeDirectory() {
            if (
                !nativeDirectory ||
                typeof nativeDirectory.getSelectedDirectory !== "function"
            ) {
                return null;
            }
            if (!nativeDirectoryLoaded) {
                selectedNativeDirectory =
                    await nativeDirectory.getSelectedDirectory();
                nativeDirectoryLoaded = true;
            }
            return selectedNativeDirectory && selectedNativeDirectory.uri
                ? selectedNativeDirectory
                : null;
        }

        async function getOpfsRoot() {
            if (!navigatorObject?.storage?.getDirectory) {
                throw new Error("This browser does not support OPFS plugin storage.");
            }
            return navigatorObject.storage.getDirectory();
        }

        async function getContext() {
            if (selectedDirectory) {
                return { root: selectedDirectory, prefix: [] };
            }
            if (await getSavedNativeDirectory()) {
                const context = {
                    root: nativeDirectoryHandle(""),
                    prefix: ["addons"],
                };
                if (!nativeStructureInitialized) {
                    await initializeAddonStructure(context);
                    nativeStructureInitialized = true;
                }
                return context;
            }
            const savedDirectory = await readSavedDirectory();
            if (savedDirectory) {
                const permission = await savedDirectory.queryPermission({
                    mode: "readwrite",
                });
                if (permission !== "granted") {
                    const error = new Error(
                        'Access to the selected "addons" folder must be re-granted using "Choose Plugin Folder".',
                    );
                    error.code = "PLUGIN_FOLDER_PERMISSION_REQUIRED";
                    throw error;
                }
                selectedDirectory = savedDirectory;
                return { root: savedDirectory, prefix: [] };
            }
            return { root: await getOpfsRoot(), prefix: ["addons"] };
        }

        async function getDataRoot() {
            return getOpfsRoot();
        }

        async function getDirectory(rootHandle, parts, create = false) {
            let current = rootHandle;
            for (const part of parts) {
                current = await current.getDirectoryHandle(part, { create });
            }
            return current;
        }

        async function initializeAddonStructure(context) {
            await getDirectory(context.root, context.prefix, true);
            for (const directory of ADDON_STORAGE_DIRECTORIES) {
                await getDirectory(
                    context.root,
                    [...context.prefix, directory],
                    true,
                );
            }
            await seedBundledAddonAssets(context);
        }

        async function seedBundledAddonAssets(context) {
            if (typeof fetcher !== "function") {
                throw new Error("Unable to load the bundled plugin assets.");
            }
            const baseUrl =
                options.baseUrl ||
                documentObject?.baseURI ||
                globalThis.location?.href;
            if (!baseUrl) {
                throw new Error("Unable to resolve the bundled plugin asset URL.");
            }
            for (const relativePath of BUNDLED_ADDON_ASSETS) {
                if (await hasRelativeFile(context, relativePath)) continue;
                let response;
                try {
                    response = await fetcher(
                        new URL(`./addons/${relativePath}`, baseUrl).href,
                        { cache: "no-store" },
                    );
                } catch (error) {
                    throw new Error(
                        `Unable to load bundled plugin asset "${relativePath}": ${error.message}`,
                    );
                }
                if (!response || !response.ok) {
                    throw new Error(
                        `Unable to load bundled plugin asset "${relativePath}" (HTTP ${response ? response.status : "unknown"}).`,
                    );
                }
                const bytes = new Uint8Array(await response.arrayBuffer());
                if (bytes.byteLength > core.LIMITS.MAX_FILE_BYTES) {
                    throw new Error(
                        `Bundled plugin asset exceeds the file size limit: ${relativePath}`,
                    );
                }
                try {
                    await writeRelative(context, relativePath, bytes);
                } catch (error) {
                    throw new Error(
                        `Unable to copy bundled plugin asset "${relativePath}" into plugin storage: ${error.message}`,
                    );
                }
            }
        }

        function pluginParts(target) {
            const normalized = core.normalizeArchivePath(target);
            if (!normalized.startsWith("addons/")) {
                throw new Error(`Plugin path is outside addons/: ${target}`);
            }
            return normalized.slice("addons/".length).split("/");
        }

        async function fileHandleFor(context, relativePath, create = false) {
            const parts = [...context.prefix, ...relativePath.split("/")];
            const name = parts.pop();
            const directory = await getDirectory(context.root, parts, create);
            return directory.getFileHandle(name, { create });
        }

        async function readRelative(context, relativePath) {
            const handle = await fileHandleFor(context, relativePath);
            const file = await handle.getFile();
            return new Uint8Array(await file.arrayBuffer());
        }

        async function writeRelative(context, relativePath, value) {
            const parts = [...context.prefix, ...relativePath.split("/")];
            const name = parts.pop();
            const directory = await getDirectory(context.root, parts, true);
            const handle = await directory.getFileHandle(name, { create: true });
            const writable = await handle.createWritable();
            try {
                await writable.write(value);
                await writable.close();
            } catch (error) {
                if (typeof writable.abort === "function") {
                    await writable.abort().catch(() => {});
                }
                throw error;
            }
        }

        async function removeRelative(context, relativePath) {
            const parts = [...context.prefix, ...relativePath.split("/")];
            const name = parts.pop();
            const directory = await getDirectory(context.root, parts);
            await directory.removeEntry(name);
        }

        async function removeEmptyDirectory(context, relativePath) {
            const parts = [...context.prefix, ...relativePath.split("/")];
            const name = parts.pop();
            try {
                const parent = await getDirectory(context.root, parts);
                const directory = await parent.getDirectoryHandle(name);
                for await (const _entry of directory.values()) return false;
                await parent.removeEntry(name);
                return true;
            } catch (error) {
                if (missing(error)) return false;
                throw error;
            }
        }

        async function readPluginFile(target) {
            const records = await listRecords();
            if (!records.some((record) => record.localeFiles.includes(target))) {
                throw new Error(`Plugin locale is not installed: ${target}`);
            }
            const context = await getContext();
            return new TextDecoder().decode(
                await readRelative(context, pluginParts(target).join("/")),
            );
        }

        async function readRecord(id, context) {
            if (!core.isPluginId(id)) throw new TypeError("Invalid plugin ID.");
            let raw;
            try {
                raw = JSON.parse(
                    new TextDecoder().decode(
                        await readRelative(context, `info/${id}.json`),
                    ),
                );
            } catch (error) {
                if (missing(error)) {
                    error.code = "PLUGIN_NOT_FOUND";
                    error.message = `Plugin "${id}" is not installed.`;
                }
                throw error;
            }
            const metadata = core.validateMetadata(raw);
            if (metadata.id_plugin !== id) {
                throw new Error(`Plugin metadata ID does not match "${id}".`);
            }
            const validateTargets = (targets) =>
                Array.isArray(targets)
                    ? targets.map((target) => {
                          const normalized = core.normalizeArchivePath(target);
                          if (!core.isOwnedTarget(normalized, id)) {
                              throw new Error(
                                  `Plugin "${id}" contains an unowned path: ${target}`,
                              );
                          }
                          return normalized;
                      })
                    : [];
            const validateTarget = (target) => {
                if (!target) return null;
                const normalized = core.normalizeArchivePath(target);
                if (!core.isOwnedTarget(normalized, id)) {
                    throw new Error(
                        `Plugin "${id}" contains an unowned path: ${target}`,
                    );
                }
                return normalized;
            };
            const sourceTargets =
                raw.sourceTargets &&
                typeof raw.sourceTargets === "object" &&
                !Array.isArray(raw.sourceTargets)
                    ? raw.sourceTargets
                    : {};
            for (const target of Object.values(sourceTargets)) {
                validateTarget(target);
            }
            const record = {
                ...metadata,
                installedFiles: validateTargets(raw.installedFiles),
                installedDirectories: validateTargets(raw.installedDirectories),
                sourceTargets,
                routeTarget: validateTarget(raw.routeTarget),
                entryTarget:
                    validateTarget(raw.entryTarget) ||
                    validateTarget(metadata.entry && sourceTargets[metadata.entry]),
                uiTarget: validateTarget(raw.uiTarget),
                overrideEntryTarget: validateTarget(raw.overrideEntryTarget),
                overrideModuleDirectory:
                    typeof raw.overrideModuleDirectory === "string"
                        ? raw.overrideModuleDirectory
                        : "",
                localeFiles: Array.isArray(raw.localeFiles)
                    ? raw.localeFiles.map((target) => {
                          const normalized = core.normalizeArchivePath(target);
                          if (!core.isOwnedTarget(normalized, id)) {
                              throw new Error(
                                  `Plugin "${id}" contains an unowned locale: ${target}`,
                              );
                          }
                          return normalized;
                      })
                    : [],
                moduleFolders: Array.isArray(raw.moduleFolders)
                    ? raw.moduleFolders.filter(
                          (folder) => typeof folder === "string",
                      )
                    : [],
                enabled: raw.enabled === true,
                state: ["LOADING", "LOADED", "ACTIVE", "INCOMPATIBLE"].includes(raw.state)
                ? raw.enabled === true ? "ENABLED" : "DISABLED"
                : typeof raw.state === "string" ? raw.state : "INSTALLED",
                error: typeof raw.error === "string" ? raw.error : "",
                manuallyPlaced: raw.manuallyPlaced === true,
                activationApproved: raw.activationApproved === true,
                grantedPermissions: Array.isArray(raw.grantedPermissions)
                    ? raw.grantedPermissions.filter((permission) =>
                          metadata.permissions.includes(permission),
                      )
                    : [],
                installedAt: raw.installedAt || "",
                updatedAt: raw.updatedAt || "",
            };
            const runtimeState = runtimeStates.get(id);
            return runtimeState
                ? { ...record, state: runtimeState.state, error: runtimeState.error }
                : record;
        }

        async function discoverManualRecords(context) {
            const discovered = [];
            const modules = new Set(["custom"]);

            async function scanPackage(moduleName, id, pluginDirectory, basePath = `addons/${moduleName}/${id}`) {
                let metadataHandle;
                try {
                    metadataHandle = await pluginDirectory.getFileHandle("META.json");
                } catch (error) {
                    if (!missing(error)) throw error;
                    metadataHandle = await pluginDirectory.getFileHandle("manifest.json");
                }
                const metadataFile = await metadataHandle.getFile();
                if (metadataFile.size > core.LIMITS.MAX_METADATA_BYTES) {
                    throw new Error(`Plugin metadata exceeds the 64 KB limit for "${id}".`);
                }
                const metadata = core.validateMetadata(JSON.parse(await metadataFile.text()));
                if (metadata.id_plugin !== id) {
                    throw new Error(`Plugin folder "${id}" does not match META.json ID "${metadata.id_plugin}".`);
                }
                const files = [];
                const directories = [basePath];
                let expandedBytes = 0;
                const entryTarget = (value) => {
                    if (!value) return null;
                    if (value.startsWith("addons/")) return value;
                    return core.normalizeArchivePath(`${basePath}/${value.replace(/^\.\//, "")}`);
                };
                async function walk(directory, relative) {
                    for await (const handle of directory.values()) {
                        if (!relative && ["META.json", "manifest.json"].includes(handle.name) && handle.kind === "file") continue;
                        const childRelative = relative ? `${relative}/${handle.name}` : handle.name;
                        const target = core.normalizeArchivePath(`${basePath}/${childRelative}`);
                        if (!core.isOwnedTarget(target, id)) {
                            throw new Error(`Plugin "${id}" contains an unowned path: ${target}`);
                        }
                        if (handle.kind === "directory") {
                            directories.push(target);
                            await walk(handle, childRelative);
                            continue;
                        }
                        if (handle.kind !== "file") {
                            throw new Error(`Unsupported filesystem entry in plugin: ${target}`);
                        }
                        const file = await handle.getFile();
                        if (file.size > core.LIMITS.MAX_FILE_BYTES) {
                            throw new Error(`Plugin file exceeds 25 MB: ${target}`);
                        }
                        expandedBytes += file.size;
                        if (expandedBytes > core.LIMITS.MAX_EXPANDED_BYTES || files.length >= core.LIMITS.MAX_FILES) {
                            throw new Error("Manually placed plugin exceeds file-count or expanded-size limits.");
                        }
                        files.push(target);
                    }
                }
                await walk(pluginDirectory, "");
                const declaredEntry = entryTarget(metadata.entry);
                if (metadata.entry && !files.includes(declaredEntry)) {
                    throw new Error(`Plugin entrypoint is not present: ${declaredEntry}`);
                }
                const overrideEntry = entryTarget(metadata.overrideEntry);
                if (metadata.overrideEntry && !files.includes(overrideEntry)) {
                    throw new Error(`Plugin override entrypoint is not present: ${overrideEntry}`);
                }
                let routeTarget = null;
                try {
                    const routeHandle = await fileHandleFor(context, `routes/${id}/route.js`);
                    const routeFile = await routeHandle.getFile();
                    if (routeFile.size > core.LIMITS.MAX_FILE_BYTES) throw new Error("Plugin route file exceeds 25 MB.");
                    if (!metadata.permissions.includes("routes")) {
                        throw new Error(`Plugin "${id}" provides route.js but does not request routes permission.`);
                    }
                    routeTarget = `addons/routes/${id}/route.js`;
                    files.push(routeTarget);
                    directories.push(`addons/routes/${id}`);
                } catch (error) {
                    if (!missing(error)) throw error;
                }
                if (metadata.route && !routeTarget) {
                    throw new Error(`Plugin route file is not present: ${metadata.route}`);
                }
                const localeFiles = [];
                let localeDirectory;
                try {
                    localeDirectory = await getDirectory(context.root, [
                        ...context.prefix,
                        "i18n",
                        id,
                        "locale",
                    ]);
                } catch (error) {
                    if (!missing(error)) throw error;
                }
                if (localeDirectory) {
                    if (!metadata.permissions.includes("i18n")) {
                        throw new Error(`Plugin "${id}" provides locale files but does not request i18n permission.`);
                    }
                    directories.push(`addons/i18n/${id}`, `addons/i18n/${id}/locale`);
                    async function scanLocales(directory, relative = "") {
                        for await (const handle of directory.values()) {
                            const child = relative ? `${relative}/${handle.name}` : handle.name;
                            const target = `addons/i18n/${id}/locale/${child}`;
                            if (handle.kind === "directory") {
                                directories.push(target);
                                await scanLocales(handle, child);
                            } else if (handle.kind === "file" && /\.json$/i.test(handle.name)) {
                                const file = await handle.getFile();
                                if (file.size > core.LIMITS.MAX_FILE_BYTES) {
                                    throw new Error(`Plugin locale exceeds 25 MB: ${target}`);
                                }
                                expandedBytes += file.size;
                                if (expandedBytes > core.LIMITS.MAX_EXPANDED_BYTES || files.length >= core.LIMITS.MAX_FILES) {
                                    throw new Error("Manually placed plugin exceeds file-count or expanded-size limits.");
                                }
                                files.push(target);
                                localeFiles.push(target);
                            } else {
                                throw new Error(`Plugin locale files must be JSON: ${target}`);
                            }
                        }
                    }
                    await scanLocales(localeDirectory);
                }
                const uiTarget = entryTarget(metadata.ui);
                if (metadata.ui && !files.includes(uiTarget)) {
                    throw new Error(`Plugin UI file is not present: ${uiTarget}`);
                }
                if (metadata.i18n && !localeFiles.length) {
                    throw new Error(`Plugin locale directory is empty or missing: ${metadata.i18n}`);
                }
                return {
                    ...metadata,
                    installedFiles: [...new Set(files)].sort(),
                    installedDirectories: [...new Set(directories)].sort(),
                    sourceTargets: {},
                    routeTarget,
                    entryTarget: declaredEntry,
                    uiTarget,
                    overrideEntryTarget: overrideEntry,
                    overrideModuleDirectory: overrideEntry
                        ? overrideEntry.slice("addons/".length, overrideEntry.lastIndexOf("/"))
                        : "",
                    localeFiles: localeFiles.sort(),
                    moduleFolders: [],
                    grantedPermissions: [],
                    enabled: false,
                    state: "DISABLED",
                    error: "",
                    activationApproved: false,
                    manuallyPlaced: true,
                    installedAt: new Date().toISOString(),
                    updatedAt: new Date().toISOString(),
                };
            }

            for (const moduleName of modules) {
                let moduleDirectory;
                try {
                    moduleDirectory = await getDirectory(context.root, [...context.prefix, moduleName]);
                } catch (error) {
                    if (missing(error)) continue;
                    throw error;
                }
                for await (const handle of moduleDirectory.values()) {
                    if (handle.kind !== "directory") continue;
                    const candidates = [];
                    if (core.isPluginId(handle.name)) {
                        candidates.push({
                            id: handle.name,
                            directory: handle,
                            basePath: `addons/${moduleName}/${handle.name}`,
                        });
                    }
                    for (const candidate of candidates) {
                        try {
                            const record = await scanPackage(
                                moduleName,
                                candidate.id,
                                candidate.directory,
                                candidate.basePath,
                            );
                            if (record) discovered.push(record);
                        } catch (error) {
                            if (missing(error)) continue;
                            discovered.push({
                                id_plugin: candidate.id, name: candidate.id, desc: "", version: "",
                                permissions: [], grantedPermissions: [], dependencies: {},
                                optionalDependencies: {}, enabled: false, state: "ERROR",
                                error: error.message, installedFiles: [], localeFiles: [],
                                manuallyPlaced: true,
                            });
                        }
                    }
                }
            }
            return discovered;
        }

        async function listRecords() {
            const context = await getContext();
            let directory;
            try {
                directory = await getDirectory(context.root, [
                    ...context.prefix,
                    "info",
                ]);
            } catch (error) {
                if (!missing(error)) throw error;
                directory = null;
            }
            const records = [];
            if (directory) for await (const handle of directory.values()) {
                const match = /^([a-z0-9_]+)\.json$/.exec(handle.name);
                if (!match || handle.kind !== "file") continue;
                try {
                    records.push(await readRecord(match[1], context));
                } catch (error) {
                    records.push({
                        id_plugin: match[1],
                        name: match[1],
                        desc: "",
                        version: "",
                        permissions: [],
                        grantedPermissions: [],
                        dependencies: {},
                        optionalDependencies: {},
                        enabled: false,
                        state: "ERROR",
                        error: error.message,
                        installedFiles: [],
                        localeFiles: [],
                        manuallyPlaced: true,
                    });
                }
            }
            const manualRecords = new Map(
                (await discoverManualRecords(context)).map((record) => [
                    record.id_plugin,
                    record,
                ]),
            );
            for (let index = 0; index < records.length; index++) {
                const record = records[index];
                const supplemental = manualRecords.get(record.id_plugin);
                if (!supplemental || supplemental.state === "ERROR") continue;
                records[index] = {
                    ...supplemental,
                    ...record,
                    installedFiles: [
                        ...new Set([
                            ...(supplemental.installedFiles || []),
                            ...(record.installedFiles || []),
                        ]),
                    ].sort(),
                    installedDirectories: [
                        ...new Set([
                            ...(supplemental.installedDirectories || []),
                            ...(record.installedDirectories || []),
                        ]),
                    ].sort(),
                    routeTarget: record.routeTarget || supplemental.routeTarget,
                    entryTarget: record.entryTarget || supplemental.entryTarget,
                    uiTarget: record.uiTarget || supplemental.uiTarget,
                    localeFiles: [
                        ...new Set([
                            ...(supplemental.localeFiles || []),
                            ...(record.localeFiles || []),
                        ]),
                    ].sort(),
                };
            }
            const knownIds = new Set(records.map((record) => record.id_plugin));
            for (const record of manualRecords.values()) {
                if (knownIds.has(record.id_plugin)) continue;
                if (record.state === "ERROR") {
                    records.push(record);
                    knownIds.add(record.id_plugin);
                    continue;
                }
                await writeRecord(context, record);
                records.push(record);
                knownIds.add(record.id_plugin);
            }
            return records.sort((a, b) => a.id_plugin.localeCompare(b.id_plugin));
        }

        async function writeRecord(context, record) {
            await writeRelative(
                context,
                `info/${record.id_plugin}.json`,
                `${JSON.stringify(record, null, 2)}\n`,
            );
        }

        async function hasRelativeFile(context, relativePath) {
            try {
                await fileHandleFor(context, relativePath);
                return true;
            } catch (error) {
                if (missing(error)) return false;
                throw error;
            }
        }

        async function planArchive(buffer, expectedId) {
            return core.planArchive(buffer, {
                expectedId,
                appFolders: options.appFolders || APP_FOLDERS,
            });
        }

        async function exportPluginToDownloads(record, contents) {
            if (!nativeDirectory) return;
            if (!fileSharer || typeof fileSharer.save !== "function") {
                throw new Error(
                    `Plugin "${record.id_plugin}" was installed, but Android file export is unavailable.`,
                );
            }
            if (typeof nativeDirectory.getAndroidSdkInt !== "function") {
                throw new Error(
                    `Plugin "${record.id_plugin}" was installed, but Android storage compatibility could not be checked.`,
                );
            }
            const files = new Map(
                contents.map((file) => [file.relativePath, file.bytes]),
            );
            files.set(
                `info/${record.id_plugin}.json`,
                new TextEncoder().encode(`${JSON.stringify(record, null, 2)}\n`),
            );
            let sdkInt;
            try {
                sdkInt = (await nativeDirectory.getAndroidSdkInt())?.sdkInt;
            } catch (error) {
                throw new Error(
                    `Plugin "${record.id_plugin}" was installed, but Android storage compatibility could not be checked: ${error.message}`,
                );
            }
            if (!Number.isInteger(sdkInt)) {
                throw new Error(
                    `Plugin "${record.id_plugin}" was installed, but Android storage compatibility could not be checked.`,
                );
            }
            if (sdkInt < 29) {
                throw new Error(
                    `Plugin "${record.id_plugin}" was installed, but exporting its addons folder tree to Downloads requires Android 10 or later.`,
                );
            }
            for (const [relativePath, bytes] of files) {
                const parts = relativePath.split("/");
                const filename = parts.pop();
                try {
                    const base64Data = bytesToBase64(bytes);
                    const result = await fileSharer.save({
                        filename,
                        contentType: "application/octet-stream",
                        base64Data:
                            base64Data || "data:application/octet-stream;base64,",
                        android: {
                            saveDirectory: "downloads",
                            relativePath: `Download/addons/${parts.join("/")}`,
                        },
                    });
                    if (result && result.success === false) {
                        throw new Error(result.error || "Android rejected the file.");
                    }
                } catch (error) {
                    throw new Error(
                        `Plugin "${record.id_plugin}" was installed, but exporting "${relativePath}" to Downloads/addons failed: ${error.message}`,
                    );
                }
            }
        }

        async function applyArchive(plan, existing) {
            const context = await getContext();
            const oldFiles = new Set(existing ? existing.installedFiles : []);
            const previous = new Map();
            const contents = [];
            const affectedTargets = new Set([
                ...oldFiles,
                ...plan.installedFiles,
            ]);
            for (const target of affectedTargets) {
                const relativePath = pluginParts(target).join("/");
                if (await hasRelativeFile(context, relativePath)) {
                    if (!oldFiles.has(target)) {
                        throw new Error(
                            `Refusing to overwrite an unowned plugin file: ${target}`,
                        );
                    }
                    previous.set(target, await readRelative(context, relativePath));
                }
            }
            const metadataPath = `info/${plan.id_plugin}.json`;
            const previousMetadata = await hasRelativeFile(context, metadataPath)
                ? await readRelative(context, metadataPath)
                : null;
            for (const file of plan.files) {
                const targetParts = pluginParts(file.target);
                const relativePath = targetParts.join("/");
                const bytes = await file.entry.async("uint8array");
                if (
                    bytes.byteLength > core.LIMITS.MAX_FILE_BYTES ||
                    bytes.byteLength !== file.entry._data?.uncompressedSize
                ) {
                    throw new Error(`Invalid expanded file size: ${file.sourcePath}`);
                }
                contents.push({ target: file.target, relativePath, bytes });
            }
            const now = new Date().toISOString();
            const record = {
                name: plan.name,
                id: plan.id_plugin,
                id_plugin: plan.id_plugin,
                desc: plan.desc,
                version: plan.version,
                dependencies: plan.dependencies,
                optionalDependencies: plan.optionalDependencies,
                permissions: plan.permissions,
                runtime: plan.runtime,
                entry: plan.entry || undefined,
                ui: plan.ui || undefined,
                route: plan.route || undefined,
                i18n: plan.i18n || undefined,
                overrideEntry: plan.overrideEntry || undefined,
                entryTarget: plan.entryTarget,
                uiTarget: plan.uiTarget,
                overrideEntryTarget: plan.overrideEntryTarget,
                overrideModuleDirectory: plan.overrideModuleDirectory,
                routeTarget: plan.routeTarget,
                localeFiles: plan.localeFiles,
                moduleFolders: plan.moduleFolders,
                installedFiles: plan.installedFiles,
                installedDirectories: plan.installedDirectories,
                sourceTargets: plan.sourceTargets,
                grantedPermissions: existing
                    ? existing.grantedPermissions.filter((permission) =>
                          plan.permissions.includes(permission),
                      )
                    : [],
                enabled: false,
                state: "DISABLED",
                error: "",
                activationApproved: false,
                installedAt: existing ? existing.installedAt : now,
                updatedAt: now,
            };
            const removedDirectories = [];
            try {
                for (const file of contents) {
                    await writeRelative(context, file.relativePath, file.bytes);
                }
                for (const target of oldFiles) {
                    if (plan.installedFiles.includes(target)) continue;
                    try {
                        await removeRelative(context, pluginParts(target).join("/"));
                    } catch (error) {
                        if (!missing(error)) throw error;
                    }
                }
                for (const target of (existing?.installedDirectories || [])
                    .filter((directory) => !plan.installedDirectories.includes(directory))
                    .sort((left, right) => right.length - left.length)) {
                    if (await removeEmptyDirectory(context, pluginParts(target).join("/"))) {
                        removedDirectories.push(target);
                    }
                }
                await writeRecord(context, record);
            } catch (error) {
                const rollbackErrors = [];
                for (const target of [...affectedTargets].reverse()) {
                    try {
                        if (previous.has(target)) {
                            await writeRelative(
                                context,
                                pluginParts(target).join("/"),
                                previous.get(target),
                            );
                        } else if (await hasRelativeFile(context, pluginParts(target).join("/"))) {
                            await removeRelative(
                                context,
                                pluginParts(target).join("/"),
                            );
                        }
                    } catch (rollbackError) {
                        rollbackErrors.push(rollbackError.message);
                    }
                }
                for (const target of removedDirectories.reverse()) {
                    try {
                        await getDirectory(
                            context.root,
                            [
                                ...context.prefix,
                                ...pluginParts(target),
                            ],
                            true,
                        );
                    } catch (rollbackError) {
                        rollbackErrors.push(rollbackError.message);
                    }
                }
                try {
                    if (previousMetadata) {
                        await writeRelative(context, metadataPath, previousMetadata);
                    } else if (await hasRelativeFile(context, metadataPath)) {
                        await removeRelative(context, metadataPath);
                    }
                    for (const target of [...plan.installedDirectories]
                        .sort((left, right) => right.length - left.length)) {
                        await removeEmptyDirectory(context, pluginParts(target).join("/"));
                    }
                } catch (rollbackError) {
                    rollbackErrors.push(rollbackError.message);
                }
                if (rollbackErrors.length) {
                    throw new Error(
                        `Plugin installation failed and rollback was incomplete: ${rollbackErrors.join("; ")}`,
                    );
                }
                throw error;
            }
            if (!existing) {
                await exportPluginToDownloads(record, contents);
            }
            return record;
        }

        async function installArchive(buffer) {
            return serialize(async () => {
                const plan = await planArchive(buffer);
                if ((await listRecords()).some((record) => record.id_plugin === plan.id_plugin)) {
                    throw new Error(`Plugin "${plan.id_plugin}" is already installed.`);
                }
                return applyArchive(plan, null);
            });
        }

        function chooseZip() {
            if (typeof options.pickZip === "function") return options.pickZip();
            if (!documentObject) {
                throw new Error("The browser file picker is unavailable.");
            }
            return new Promise((resolve, reject) => {
                const input = documentObject.createElement("input");
                input.type = "file";
                input.accept = ".zip,application/zip";
                input.style.position = "fixed";
                input.style.left = "-10000px";
                input.style.width = "1px";
                input.style.height = "1px";
                input.style.opacity = "0";
                const finish = (file) => {
                    input.remove();
                    resolve(file || null);
                };
                input.addEventListener("change", () => finish(input.files[0]));
                input.addEventListener("cancel", () => finish(null), { once: true });
                documentObject.body.append(input);
                input.click();
            });
        }

        async function install() {
            const file = await chooseZip();
            if (!file) return null;
            if (file.size > core.LIMITS.MAX_ARCHIVE_BYTES) {
                throw new Error("Plugin ZIP must be no larger than 25 MB.");
            }
            return installArchive(await file.arrayBuffer());
        }

        async function update(id) {
            const existing = (await listRecords()).find(
                (record) => record.id_plugin === id,
            );
            if (!existing) throw new Error(`Plugin "${id}" is not installed.`);
            if (existing.enabled) {
                throw new Error(`Disable plugin "${id}" before updating it.`);
            }
            const file = await chooseZip();
            if (!file) return null;
            if (file.size > core.LIMITS.MAX_ARCHIVE_BYTES) {
                throw new Error("Plugin ZIP must be no larger than 25 MB.");
            }
            const buffer = await file.arrayBuffer();
            return serialize(async () => {
                const plan = await planArchive(buffer, id);
                const records = new Map(
                    (await listRecords()).map((record) => [
                        record.id_plugin,
                        record,
                    ]),
                );
                for (const [dependencyId, range] of Object.entries(plan.dependencies)) {
                    const dependency = records.get(dependencyId);
                    if (!dependency || !semver.satisfies(dependency.version, range)) {
                        throw new Error(
                            `Updated plugin "${id}" requires compatible plugin "${dependencyId}" (${range}).`,
                        );
                    }
                }
                for (const dependent of records.values()) {
                    const range = dependent.dependencies?.[id];
                    if (
                        dependent.id_plugin !== id &&
                        range &&
                        !semver.satisfies(plan.version, range)
                    ) {
                        throw new Error(
                            `Update would break ${dependent.id_plugin}: it requires ${id} ${range}.`,
                        );
                    }
                }
                return applyArchive(plan, existing);
            });
        }

        async function selectDirectory() {
            if (
                nativeDirectory &&
                typeof nativeDirectory.pickDirectory === "function"
            ) {
                const directory = await nativeDirectory.pickDirectory();
                if (!directory || !directory.uri) return false;
                selectedDirectory = null;
                selectedNativeDirectory = directory;
                nativeDirectoryLoaded = true;
                nativeStructureInitialized = false;
                await getContext();
                return true;
            }
            if (typeof showDirectoryPicker !== "function") {
                throw new Error(
                    "This browser cannot write to a selected folder. Plugin files will use OPFS storage.",
                );
            }
            const handle = await showDirectoryPicker({ mode: "readwrite" });
            if (String(handle.name).toLowerCase() !== "addons") {
                throw new Error('Choose the application "addons" folder.');
            }
            if (typeof handle.queryPermission === "function") {
                let permission = await handle.queryPermission({ mode: "readwrite" });
                if (
                    permission !== "granted" &&
                    typeof handle.requestPermission === "function"
                ) {
                    permission = await handle.requestPermission({
                        mode: "readwrite",
                    });
                }
                if (permission !== "granted") {
                    throw new Error('Write permission for the "addons" folder was denied.');
                }
            }
            selectedDirectory = handle;
            await saveDirectory(handle);
            return true;
        }

        async function getRecordMap() {
            return new Map(
                (await listRecords()).map((record) => [record.id_plugin, record]),
            );
        }

        async function dependencyOrder(id, records, requireEnabled, visiting = [], complete = new Set()) {
            if (complete.has(id)) return [];
            if (visiting.includes(id)) {
                throw new Error(
                    `Circular plugin dependency: ${[...visiting, id].join(" -> ")}`,
                );
            }
            const record = records.get(id);
            if (!record) {
                throw new Error(`Required plugin "${id}" is not installed.`);
            }
            const order = [];
            for (const [dependencyId, range] of Object.entries(record.dependencies || {}).sort(
                ([left], [right]) => left.localeCompare(right),
            )) {
                const dependency = records.get(dependencyId);
                if (!dependency) {
                    throw new Error(
                        `Plugin "${id}" requires missing plugin "${dependencyId}" (${range}).`,
                    );
                }
                if (!semver.satisfies(dependency.version, range)) {
                    throw new Error(
                        `Plugin "${id}" requires ${dependencyId} ${range}, but ${dependency.version} is installed.`,
                    );
                }
                if (requireEnabled && !dependency.enabled) {
                    throw new Error(
                        `Plugin "${id}" requires disabled plugin "${dependencyId}".`,
                    );
                }
                order.push(
                    ...(await dependencyOrder(
                        dependencyId,
                        records,
                        requireEnabled,
                        [...visiting, id],
                        complete,
                    )),
                );
            }
            complete.add(id);
            order.push(id);
            return order;
        }

        async function grantPermissions(id, permissions) {
            return serialize(async () => {
                const context = await getContext();
                const record = await readRecord(id, context);
                if (record.enabled) throw new Error("Disable the plugin before granting permissions.");
                if (permissions.some((permission) => !record.permissions.includes(permission))) {
                    throw new Error(`Plugin "${id}" did not request every permission.`);
                }
                record.grantedPermissions = [
                    ...new Set([...record.grantedPermissions, ...permissions]),
                ];
                await writeRecord(context, record);
                return record;
            });
        }

        async function approveActivation(id) {
            return serialize(async () => {
                const context = await getContext();
                const record = await readRecord(id, context);
                if (record.enabled) throw new Error("Disable the plugin before confirming activation.");
                record.activationApproved = true;
                await writeRecord(context, record);
                return record;
            });
        }

        async function planEnable(id) {
            const records = await getRecordMap();
            if (!records.has(id)) throw new Error(`Plugin "${id}" is not installed.`);
            const order = await dependencyOrder(id, records, false);
            for (const pluginId of order) {
                const plugin = records.get(pluginId);
                const missingPermissions = plugin.permissions.filter(
                    (permission) => !plugin.grantedPermissions.includes(permission),
                );
                if (!missingPermissions.length && plugin.activationApproved) continue;
                const translate = (key, fallback) =>
                    typeof globalThis.window?.t === "function"
                        ? globalThis.window.t(key, fallback)
                        : fallback;
                const message = [
                    `${translate("spa.plugin.allowPermissions", "Allow plugin permissions?")}`,
                    plugin.name,
                    `${translate("spa.plugin.requested", "Requested")}: ${plugin.permissions.join(", ") || "none"}`,
                    `${translate("spa.plugin.notGranted", "Not yet granted")}: ${missingPermissions.join(", ") || "none"}`,
                ].join("\n\n");
                const approved =
                    typeof options.confirm === "function"
                        ? await options.confirm(message, plugin)
                        : globalThis.window.confirm(message);
                if (!approved) {
                    throw new Error(
                        `Activation canceled because permissions were not approved for "${plugin.id_plugin}".`,
                    );
                }
                if (missingPermissions.length) {
                    await grantPermissions(pluginId, missingPermissions);
                }
                await approveActivation(pluginId);
            }
            const refreshed = await getRecordMap();
            return (await planEnableWithoutPrompt(id)).map((pluginId) =>
                refreshed.get(pluginId),
            );
        }

        async function planEnableWithoutPrompt(id) {
            const records = await getRecordMap();
            return dependencyOrder(id, records, false);
        }

        async function enabledPlan() {
            const records = await getRecordMap();
            const enabled = [...records.values()]
                .filter((record) => record.enabled)
                .sort((left, right) => left.id_plugin.localeCompare(right.id_plugin));
            const order = [];
            const errors = {};
            for (const record of enabled) {
                try {
                    for (const id of await dependencyOrder(
                        record.id_plugin,
                        records,
                        true,
                    )) {
                        if (!order.includes(id)) order.push(id);
                    }
                } catch (error) {
                    errors[record.id_plugin] = error.message;
                }
            }
            return { order, errors };
        }

        async function setState(id, state, error = "") {
            if (
                ![
                    "DISABLED",
                    "LOADING",
                    "LOADED",
                    "ACTIVE",
                    "NETWORK_UNAVAILABLE",
                    "ERROR",
                    "INCOMPATIBLE",
                ].includes(state)
            ) {
                throw new Error(`Invalid plugin state: ${state}`);
            }
            return serialize(async () => {
                const context = await getContext();
                const record = await readRecord(id, context);
                if (
                    (state === "LOADING" || state === "LOADED" || state === "ACTIVE") &&
                    !record.activationApproved
                ) {
                    throw new Error(`Plugin "${id}" has not been approved for activation.`);
                }
                const message = String(error || "").slice(0, 2000);
                if (
                    state === "LOADING" ||
                    state === "ACTIVE" ||
                    state === "NETWORK_UNAVAILABLE" ||
                    state === "INCOMPATIBLE"
                ) {
                    runtimeStates.set(id, { state, error: message });
                    return { ...record, state, error: message };
                }
                if (state === "LOADED") {
                    const configurationChanged = !record.enabled;
                    record.enabled = true;
                    record.state = "ENABLED";
                    record.error = "";
                    if (configurationChanged) {
                        record.updatedAt = new Date().toISOString();
                        await writeRecord(context, record);
                    }
                    runtimeStates.set(id, { state: "LOADED", error: "" });
                    return { ...record, state: "LOADED" };
                }
                runtimeStates.delete(id);
                record.state = state;
                record.error = state === "ERROR" ? message : "";
                if (state === "DISABLED" || state === "ERROR") record.enabled = false;
                record.updatedAt = new Date().toISOString();
                await writeRecord(context, record);
                return record;
            });
        }

        async function disablePlan(id) {
            const records = await getRecordMap();
            if (!records.has(id)) throw new Error(`Plugin "${id}" is not installed.`);
            const order = [];
            const visited = new Set();
            const visit = (pluginId) => {
                if (visited.has(pluginId)) return;
                visited.add(pluginId);
                const dependents = [...records.values()]
                    .filter(
                        (record) =>
                            record.enabled &&
                            Object.prototype.hasOwnProperty.call(
                                record.dependencies || {},
                                pluginId,
                            ),
                    )
                    .sort((left, right) => left.id_plugin.localeCompare(right.id_plugin));
                for (const dependent of dependents) {
                    if (!order.includes(dependent.id_plugin)) visit(dependent.id_plugin);
                }
                if (!order.includes(pluginId)) order.push(pluginId);
            };
            visit(id);
            return order;
        }

        async function planDisable(id) {
            const pluginIds = await disablePlan(id);
            const dependents = pluginIds.filter((pluginId) => pluginId !== id);
            if (!dependents.length) return { canceled: false, pluginIds };
            const translate = (key, fallback) =>
                typeof globalThis.window?.t === "function"
                    ? globalThis.window.t(key, fallback)
                    : fallback;
            const approved =
                typeof options.confirm === "function"
                    ? await options.confirm(
                          `${translate("spa.plugin.disableDependents", "Disable dependent plugins?")}\n\n${dependents.join(", ")}`,
                      )
                    : globalThis.window.confirm(
                          `${translate("spa.plugin.disableDependents", "Disable dependent plugins?")}\n\n${dependents.join(", ")}`,
                      );
            return { canceled: !approved, pluginIds };
        }

        async function uninstall(id) {
            const context = await getContext();
            const record = await readRecord(id, context);
            if (record.manuallyPlaced) {
                throw new Error(`Remove manually placed plugin "${id}" from the addons folder instead.`);
            }
            if (record.enabled) throw new Error(`Disable plugin "${id}" before uninstalling it.`);
            const activeDependents = (await listRecords())
                .filter(
                    (candidate) =>
                        candidate.enabled &&
                        Object.prototype.hasOwnProperty.call(
                            candidate.dependencies || {},
                            id,
                        ),
                )
                .map((candidate) => candidate.id_plugin);
            if (activeDependents.length) {
                throw new Error(
                    `Disable active dependent plugins before uninstalling "${id}": ${activeDependents.join(", ")}.`,
                );
            }
            const translate = (key, fallback) =>
                typeof globalThis.window?.t === "function"
                    ? globalThis.window.t(key, fallback)
                    : fallback;
            const message = `${translate("spa.plugin.uninstallConfirm", "Remove this plugin and its installed files?")}\n\n${record.name}`;
            const approved =
                typeof options.confirm === "function"
                    ? await options.confirm(message, record)
                    : globalThis.window.confirm(message);
            if (!approved) return null;
            const targets = [
                ...new Set([
                    ...record.installedFiles,
                    `addons/info/${id}.json`,
                ]),
            ];
            const previous = new Map();
            for (const target of targets) {
                const relativePath = pluginParts(target).join("/");
                if (await hasRelativeFile(context, relativePath)) {
                    previous.set(target, await readRelative(context, relativePath));
                }
            }
            const removed = [];
            const removedDirectories = [];
            try {
                for (const target of targets) {
                    try {
                        await removeRelative(context, pluginParts(target).join("/"));
                        removed.push(target);
                    } catch (error) {
                        if (!missing(error)) throw error;
                    }
                }
                for (const target of record.installedDirectories
                    .slice()
                    .sort((left, right) => right.length - left.length)) {
                    if (await removeEmptyDirectory(context, pluginParts(target).join("/"))) {
                        removedDirectories.push(target);
                    }
                }
            } catch (error) {
                const rollbackErrors = [];
                for (const target of removed.reverse()) {
                    try {
                        await writeRelative(
                            context,
                            pluginParts(target).join("/"),
                            previous.get(target),
                        );
                    } catch (rollbackError) {
                        rollbackErrors.push(rollbackError.message);
                    }
                }
                for (const target of removedDirectories.reverse()) {
                    try {
                        await getDirectory(
                            context.root,
                            [...context.prefix, ...pluginParts(target)],
                            true,
                        );
                    } catch (rollbackError) {
                        rollbackErrors.push(rollbackError.message);
                    }
                }
                if (rollbackErrors.length) {
                    throw new Error(
                        `Plugin removal failed and rollback was incomplete: ${rollbackErrors.join("; ")}`,
                    );
                }
                throw error;
            }
            await removePluginData(id);
            return { id_plugin: id, uninstalled: true };
        }

        async function revokePermissions(id) {
            const context = await getContext();
            const record = await readRecord(id, context);
            if (record.enabled) throw new Error("Disable the plugin before revoking permissions.");
            const approved =
                typeof options.confirm === "function"
                    ? await options.confirm(
                          `${
                              typeof globalThis.window?.t === "function"
                                  ? globalThis.window.t(
                                        "spa.plugin.revokeConfirm",
                                        "Revoke all granted permissions?",
                                    )
                                  : "Revoke all granted permissions?"
                          }\n\n${record.name}`,
                          record,
                      )
                    : globalThis.window.confirm(
                          `${
                              typeof globalThis.window?.t === "function"
                                  ? globalThis.window.t(
                                        "spa.plugin.revokeConfirm",
                                        "Revoke all granted permissions?",
                                    )
                                  : "Revoke all granted permissions?"
                          }\n\n${record.name}`,
                      );
            if (!approved) return null;
            record.grantedPermissions = [];
            await writeRecord(context, record);
            return record;
        }

        async function assertStoragePermission(id) {
            const context = await getContext();
            const record = await readRecord(id, context);
            if (
                !record.enabled &&
                record.state !== "LOADING" &&
                record.state !== "LOADED"
            ) {
                throw new Error(`Plugin "${id}" is not active.`);
            }
            if (!record.grantedPermissions.includes("storage")) {
                throw new Error(
                    `Plugin "${id}" has not been granted the "storage" permission.`,
                );
            }
            return record;
        }

        async function readPluginData(id, key) {
            if (typeof key !== "string" || !key || key.length > 200) {
                throw new TypeError("Plugin data keys must be non-empty strings.");
            }
            await assertStoragePermission(id);
            const rootHandle = await getDataRoot();
            let bytes;
            try {
                const context = { root: rootHandle, prefix: ["plugin-data"] };
                bytes = await readRelative(context, `${id}.json`);
            } catch (error) {
                if (missing(error)) return null;
                throw error;
            }
            if (bytes.byteLength > MAX_DATA_BYTES) {
                throw new Error("Plugin data exceeds the 5 MB limit.");
            }
            const data = JSON.parse(new TextDecoder().decode(bytes));
            return Object.prototype.hasOwnProperty.call(data, key) ? data[key] : null;
        }

        async function writePluginData(id, key, value) {
            if (
                typeof key !== "string" ||
                !key ||
                key.length > 200 ||
                ["__proto__", "constructor", "prototype"].includes(key)
            ) {
                throw new TypeError("Plugin data keys must be non-empty strings.");
            }
            await assertStoragePermission(id);
            const rootHandle = await getDataRoot();
            const context = { root: rootHandle, prefix: ["plugin-data"] };
            let current = Object.create(null);
            try {
                current = JSON.parse(
                    new TextDecoder().decode(
                        await readRelative(context, `${id}.json`),
                    ),
                );
            } catch (error) {
                if (!missing(error)) throw error;
            }
            if (!current || typeof current !== "object" || Array.isArray(current)) {
                throw new TypeError("Plugin storage data must be a JSON object.");
            }
            const encoded = JSON.stringify(value);
            if (typeof encoded !== "string") {
                throw new TypeError("Plugin data must be JSON serializable.");
            }
            current[key] = JSON.parse(encoded);
            const serialized = JSON.stringify(current);
            if (new TextEncoder().encode(serialized).byteLength > MAX_DATA_BYTES) {
                throw new Error("Plugin data exceeds the 5 MB limit.");
            }
            await writeRelative(context, `${id}.json`, serialized);
            return true;
        }

        async function removePluginData(id) {
            const rootHandle = await getDataRoot();
            try {
                await removeRelative(
                    { root: rootHandle, prefix: ["plugin-data"] },
                    `${id}.json`,
                );
            } catch (error) {
                if (!missing(error)) throw error;
            }
        }

        async function readEntry(id) {
            const context = await getContext();
            const record = await readRecord(id, context);
            if (
                !record.activationApproved ||
                record.state !== "LOADING" ||
                record.runtime !== "sandbox-worker-v1" ||
                record.overrideEntryTarget ||
                typeof record.entryTarget !== "string" ||
                !/\.js$/i.test(record.entryTarget)
            ) {
                throw new Error(`Plugin "${id}" is not approved for the sandbox runtime.`);
            }
            const bytes = await readRelative(
                context,
                pluginParts(record.entryTarget).join("/"),
            );
            if (bytes.byteLength > 2 * 1024 * 1024) {
                throw new Error(`Plugin "${id}" entry exceeds the 2 MB limit.`);
            }
            return new TextDecoder().decode(bytes);
        }

        return Object.freeze({
            list: listRecords,
            install,
            update,
            selectDirectory,
            planEnable,
            enabledPlan,
            setState,
            planDisable,
            uninstall,
            revokePermissions,
            readData: readPluginData,
            writeData: writePluginData,
            readEntry,
            readFile: readPluginFile,
        });
    }

    async function isLockFilePresent(fetcher = globalThis.fetch, baseUrl) {
        if (typeof fetcher !== "function") {
            throw new Error("The application lock-file reader is unavailable.");
        }
        const resolvedBase = baseUrl || globalThis.document?.baseURI;
        const url = new URL("./addons/lock.json", resolvedBase);

        try {
            const response = await fetcher(url.href, { cache: "no-store" });
            if (response.status === 404) return false;
            if (!response.ok) {
                throw new Error(`Unable to check addons/lock.json (HTTP ${response.status}).`);
            }
            const contentType = response.headers?.get("content-type") || "";
            const body = await response.text();
            return (
                !contentType.toLowerCase().includes("text/html") &&
                !/^\s*(?:<!doctype\s+html|<html\b)/i.test(body)
            );
        } catch (error) {
            if (url.protocol === "file:" && error instanceof TypeError) {
                return false;
            }
            throw error;
        }
    }


    return Object.freeze({ create, isLockFilePresent });
});
