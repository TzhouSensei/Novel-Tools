"use strict";

const fs = require("node:fs");
const fsp = fs.promises;
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const semver = require("semver");
const JSZip = require("../epub/jszip.min.js");
const createPluginCore = require("./plugin-core");

class PluginStoreError extends Error {
    constructor(code, message) {
        super(message);
        this.name = "PluginStoreError";
        this.code = code;
    }
}

function fail(code, message) {
    throw new PluginStoreError(code, message);
}

const pluginCore = createPluginCore({ JSZip, semver, fail });
const RESERVED_PLUGIN_FOLDERS = new Set(
    pluginCore.RESERVED_PLUGIN_FOLDERS,
);
const PERMISSIONS = new Set(pluginCore.PERMISSIONS);
const {
    MAX_ARCHIVE_BYTES,
    MAX_EXPANDED_BYTES,
    MAX_FILE_BYTES,
} = pluginCore.LIMITS;
const {
    isPluginId,
    validatePathSegment,
    normalizeArchivePath,
    validateMetadata,
    isSymlinkEntry,
} = pluginCore;

function resolveInside(root, relativePath) {
    const normalized = normalizeArchivePath(relativePath);
    const absolute = path.resolve(root, ...normalized.split("/"));
    const relative = path.relative(root, absolute);
    if (
        !relative ||
        relative === ".." ||
        relative.startsWith(`..${path.sep}`) ||
        path.isAbsolute(relative)
    ) {
        fail("INVALID_PATH", `Plugin path escapes its install root: ${relativePath}`);
    }
    return absolute;
}

function applicationDirectories(appRoot, pluginRoot) {
    const applicationRoot = path.join(appRoot, "app");
    const sourceRoot = fs.existsSync(applicationRoot) ? applicationRoot : appRoot;
    const discovered = new Set();
    try {
        for (const entry of fs.readdirSync(sourceRoot, { withFileTypes: true })) {
            if (
                entry.isDirectory() &&
                !entry.isSymbolicLink() &&
                !RESERVED_PLUGIN_FOLDERS.has(entry.name)
            ) {
                discovered.add(entry.name);
            }
        }
    } catch (error) {
        fail("APP_MODULE_SCAN_FAILED", `Unable to inspect application modules: ${error.message}`);
    }
    return discovered;
}

async function lstatIfPresent(filePath) {
    try {
        return await fsp.lstat(filePath);
    } catch (error) {
        if (error.code === "ENOENT") return null;
        throw error;
    }
}

function createPluginStore(options = {}) {
    const appRoot = path.resolve(options.appRoot || path.join(__dirname, "..", ".."));
    const userDataRoot = path.resolve(
        options.userDataRoot || path.join(appRoot, "user-data"),
    );
    const pluginRoot = path.join(userDataRoot, "addons");
    const infoRoot = path.join(pluginRoot, "info");
    const packagedPluginRoot =
        process.resourcesPath && appRoot.includes("app.asar")
            ? path.join(process.resourcesPath, "addons")
            : null;
    const appPluginRoot =
        packagedPluginRoot && fs.existsSync(packagedPluginRoot)
            ? packagedPluginRoot
            : path.join(appRoot, "addons");
    const appInfoRoot = path.join(appPluginRoot, "info");
    const runtimeStates = new Map();
    let operationQueue = Promise.resolve();

    function serialize(operation) {
        const result = operationQueue.then(operation);
        operationQueue = result.catch(() => {});
        return result;
    }

    async function ensureSafeDirectory(root, relativeDirectory) {
        const parts = relativeDirectory ? relativeDirectory.split("/") : [];
        let current = root;
        const rootStat = await lstatIfPresent(current);
        if (!rootStat || !rootStat.isDirectory() || rootStat.isSymbolicLink()) {
            fail("UNSAFE_INSTALL_ROOT", "The application install root is unavailable.");
        }

        for (const part of parts) {
            validatePathSegment(part, relativeDirectory);
            current = path.join(current, part);
            let stat = await lstatIfPresent(current);
            if (!stat) {
                await fsp.mkdir(current);
                stat = await fsp.lstat(current);
            }
            if (!stat.isDirectory() || stat.isSymbolicLink()) {
                fail("UNSAFE_INSTALL_ROOT", `Unsafe install directory: ${current}`);
            }
        }
        return current;
    }

    async function ensurePluginRoots() {
        await fsp.mkdir(pluginRoot, { recursive: true });
        const pluginRootStat = await fsp.lstat(pluginRoot);
        if (!pluginRootStat.isDirectory() || pluginRootStat.isSymbolicLink()) {
            fail("UNSAFE_INSTALL_ROOT", "The plugin install directory is unsafe.");
        }
        await ensureSafeDirectory(pluginRoot, "info");
        await fsp.mkdir(path.join(userDataRoot, "addons"), { recursive: true });
        const userPluginsStat = await fsp.lstat(
            path.join(userDataRoot, "addons"),
        );
        if (!userPluginsStat.isDirectory() || userPluginsStat.isSymbolicLink()) {
            fail("UNSAFE_INSTALL_ROOT", "The plugin data directory is unsafe.");
        }
    }

    async function getAppInfoRoot() {
        const pluginStat = await lstatIfPresent(appPluginRoot);
        if (!pluginStat) return null;
        if (!pluginStat.isDirectory() || pluginStat.isSymbolicLink()) {
            fail("UNSAFE_INSTALL_ROOT", "The application plugin directory is unsafe.");
        }
        const infoStat = await lstatIfPresent(appInfoRoot);
        if (!infoStat) return null;
        if (!infoStat.isDirectory() || infoStat.isSymbolicLink()) {
            fail("UNSAFE_INSTALL_ROOT", "The application plugin metadata directory is unsafe.");
        }
        return appInfoRoot;
    }

    function metadataPath(id) {
        if (!isPluginId(id)) fail("INVALID_PLUGIN_ID", "Invalid plugin ID.");
        return path.join(infoRoot, `${id}.json`);
    }

    function installedPath(target) {
        const normalized = normalizeArchivePath(target);
        if (!normalized.startsWith("addons/")) {
            fail("INVALID_PATH", `Plugin target is outside addons/: ${target}`);
        }
        return resolveInside(pluginRoot, normalized.slice("addons/".length));
    }

    async function lstatInstalledTarget(targetRel) {
        const absolute = installedPath(targetRel);
        const relative = path.relative(pluginRoot, absolute);
        let current = pluginRoot;
        const parts = relative.split(path.sep);
        const rootStat = await lstatIfPresent(current);
        if (!rootStat || !rootStat.isDirectory() || rootStat.isSymbolicLink()) {
            fail("UNSAFE_INSTALL_ROOT", "The plugin install directory is unsafe.");
        }
        for (const part of parts.slice(0, -1)) {
            current = path.join(current, part);
            const stat = await lstatIfPresent(current);
            if (!stat) return null;
            if (!stat.isDirectory() || stat.isSymbolicLink()) {
                fail("UNSAFE_INSTALL_ROOT", `Unsafe plugin directory: ${current}`);
            }
        }
        return lstatIfPresent(absolute);
    }

    async function lstatAppTarget(targetRel) {
        const baseRoot = targetRel.startsWith("addons/")
            ? path.dirname(appPluginRoot)
            : appRoot;
        const absolute = resolveInside(baseRoot, targetRel);
        const rootStat = await lstatIfPresent(baseRoot);
        if (!rootStat || !rootStat.isDirectory() || rootStat.isSymbolicLink()) {
            fail("UNSAFE_INSTALL_ROOT", "The application install root is unsafe.");
        }
        let current = baseRoot;
        const parts = path.relative(baseRoot, absolute).split(path.sep);
        for (const [index, part] of parts.entries()) {
            current = path.join(current, part);
            const stat = await lstatIfPresent(current);
            if (!stat) return null;
            if (
                stat.isSymbolicLink() ||
                (index < parts.length - 1 && !stat.isDirectory())
            ) {
                fail("UNSAFE_INSTALL_ROOT", `Unsafe application plugin path: ${targetRel}`);
            }
            if (index === parts.length - 1) return stat;
        }
        return null;
    }

    function validateStoredTarget(value, id) {
        const target = normalizeArchivePath(value);
        const parts = target.split("/");
        const owned =
            parts[0] === "addons" &&
            ((parts[1] === "custom" &&
                (parts[2] === id || parts[3] === id)) ||
                (parts[1] === "i18n" && parts[2] === id) ||
                (parts[1] === "routes" && parts[2] === id) ||
                (parts[1] === "override" && parts[2] === id) ||
                (!RESERVED_PLUGIN_FOLDERS.has(parts[1]) && parts[2] === id));
        if (!owned) {
            fail("INVALID_METADATA", `Plugin ${id} contains an unowned path: ${target}`);
        }
        return target;
    }

    async function readRecord(id) {
        await ensurePluginRoots();
        let filePath = metadataPath(id);
        let stat = await lstatIfPresent(filePath);
        let manuallyPlaced = false;
        if (!stat) {
            const appInfoRoot = await getAppInfoRoot();
            if (appInfoRoot) {
                filePath = path.join(appInfoRoot, `${id}.json`);
                stat = await lstatIfPresent(filePath);
                manuallyPlaced = !!stat;
            }
        }
        if (!stat) {
            fail("PLUGIN_NOT_FOUND", `Plugin "${id}" is not installed.`);
        }
        if (!stat.isFile() || stat.isSymbolicLink()) {
            fail("UNSAFE_INSTALL_ROOT", `Unsafe plugin metadata file: ${filePath}`);
        }
        let raw;
        try {
            raw = JSON.parse(await fsp.readFile(filePath, "utf8"));
        } catch (error) {
            if (error instanceof SyntaxError) {
                fail("INVALID_INSTALLED_METADATA", `Plugin "${id}" metadata is invalid.`);
            }
            throw error;
        }

        const base = validateMetadata(raw);
        if (base.id_plugin !== id) {
            fail("INVALID_INSTALLED_METADATA", `Plugin metadata ID does not match "${id}".`);
        }
        const installedFiles = Array.isArray(raw.installedFiles)
            ? raw.installedFiles.map((item) => validateStoredTarget(item, id))
            : [];
        const installedDirectories = Array.isArray(raw.installedDirectories)
            ? raw.installedDirectories.map((item) =>
                  validateStoredTarget(item, id),
              )
            : [];
        const sourceTargets =
            raw.sourceTargets && typeof raw.sourceTargets === "object"
                ? raw.sourceTargets
                : {};
        for (const target of Object.values(sourceTargets)) {
            validateStoredTarget(target, id);
        }

        const record = {
            ...base,
            installedFiles,
            installedDirectories,
            sourceTargets,
            routeTarget: raw.routeTarget
                ? validateStoredTarget(raw.routeTarget, id)
                : null,
            entryTarget: raw.entryTarget
                ? validateStoredTarget(raw.entryTarget, id)
                : null,
            uiTarget: raw.uiTarget
                ? validateStoredTarget(raw.uiTarget, id)
                : null,
            overrideEntryTarget: raw.overrideEntryTarget
                ? validateStoredTarget(raw.overrideEntryTarget, id)
                : null,
            overrideModuleDirectory:
                typeof raw.overrideModuleDirectory === "string"
                    ? raw.overrideModuleDirectory
                    : "",
            localeFiles: Array.isArray(raw.localeFiles)
                ? raw.localeFiles.map((item) => validateStoredTarget(item, id))
                : [],
            moduleFolders: Array.isArray(raw.moduleFolders)
                ? raw.moduleFolders.filter(
                      (item) => typeof item === "string" && item,
                  )
                : [],
            enabled: raw.enabled === true,
            state: ["LOADING", "LOADED", "ACTIVE", "INCOMPATIBLE"].includes(raw.state)
                ? raw.enabled === true ? "ENABLED" : "DISABLED"
                : typeof raw.state === "string" ? raw.state : "INSTALLED",
            error: typeof raw.error === "string" ? raw.error : "",
            manuallyPlaced: manuallyPlaced || raw.manuallyPlaced === true,
            activationApproved: raw.activationApproved === true,
            grantedPermissions: Array.isArray(raw.grantedPermissions)
                ? raw.grantedPermissions.filter((item) =>
                      base.permissions.includes(item),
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

    async function discoverManualRecords() {
        const discovered = new Map();
        const roots = [pluginRoot, appPluginRoot];
        const modules = new Set(["custom"]);

        async function scanPackage(root, moduleName, id, directory, basePath = `addons/${moduleName}/${id}`) {
            let metadataPath = path.join(directory, "META.json");
            const metadataStat = await lstatIfPresent(metadataPath);
            if (!metadataStat) {
                metadataPath = path.join(directory, "manifest.json");
            }
            const actualMetadataStat = metadataStat || await lstatIfPresent(metadataPath);
            if (!actualMetadataStat) return null;
            if (!actualMetadataStat.isFile() || actualMetadataStat.isSymbolicLink() || actualMetadataStat.size > pluginCore.LIMITS.MAX_METADATA_BYTES) {
                fail("INVALID_INSTALLED_METADATA", `Unsafe or oversized plugin metadata for "${id}".`);
            }
            let metadata;
            try {
                metadata = validateMetadata(JSON.parse(await fsp.readFile(metadataPath, "utf8")));
            } catch (error) {
                if (error instanceof PluginStoreError) throw error;
                fail("INVALID_INSTALLED_METADATA", `Plugin "${id}" metadata is invalid: ${error.message}`);
            }
            if (metadata.id_plugin !== id) {
                fail("INVALID_INSTALLED_METADATA", `Plugin folder "${id}" does not match META.json ID "${metadata.id_plugin}".`);
            }
            const files = [];
            const directories = [basePath];
            let expandedBytes = 0;
            const entryTarget = (value) => {
                if (!value) return null;
                if (value.startsWith("addons/")) return value;
                return normalizeArchivePath(`${basePath}/${value.replace(/^\.\//, "")}`);
            };
            async function walk(current, relative) {
                for (const entry of await fsp.readdir(current, { withFileTypes: true })) {
                    if (!relative && ["META.json", "manifest.json"].includes(entry.name)) continue;
                    validatePathSegment(entry.name, entry.name);
                    const childRelative = relative ? `${relative}/${entry.name}` : entry.name;
                    const target = normalizeArchivePath(`${basePath}/${childRelative}`);
                    validateStoredTarget(target, id);
                    const absolute = path.join(current, entry.name);
                    const stat = await fsp.lstat(absolute);
                    if (stat.isSymbolicLink()) fail("INVALID_PATH", `Symbolic links are not allowed: ${target}`);
                    if (stat.isDirectory()) {
                        directories.push(target);
                        await walk(absolute, childRelative);
                    } else if (stat.isFile()) {
                        if (stat.size > MAX_FILE_BYTES) fail("ARCHIVE_TOO_LARGE", `Plugin file exceeds 25 MB: ${target}`);
                        expandedBytes += stat.size;
                        if (expandedBytes > MAX_EXPANDED_BYTES || files.length >= pluginCore.LIMITS.MAX_FILES) {
                            fail("ARCHIVE_TOO_LARGE", "Manually placed plugin exceeds file-count or expanded-size limits.");
                        }
                        files.push(target);
                    } else {
                        fail("INVALID_PATH", `Unsupported filesystem entry: ${target}`);
                    }
                }
            }
            await walk(directory, "");
            const declaredEntry = entryTarget(metadata.entry);
            if (metadata.entry && !files.includes(declaredEntry)) {
                fail("INVALID_ENTRY", `Plugin entrypoint is not present: ${declaredEntry}`);
            }
            const overrideEntry = entryTarget(metadata.overrideEntry);
            if (metadata.overrideEntry && !files.includes(overrideEntry)) {
                fail("INVALID_ENTRY", `Plugin override entrypoint is not present: ${overrideEntry}`);
            }
            let routeTarget = null;
            const routePath = path.join(root, "routes", id, "route.js");
            const routeStat = await lstatIfPresent(routePath);
            if (routeStat) {
                if (!routeStat.isFile() || routeStat.isSymbolicLink() || routeStat.size > MAX_FILE_BYTES) {
                    fail("INVALID_PATH", `Unsafe route module for plugin "${id}".`);
                }
                if (!metadata.permissions.includes("routes")) {
                    fail("INVALID_METADATA", `Plugin "${id}" provides route.js but does not request routes permission.`);
                }
                routeTarget = `addons/routes/${id}/route.js`;
                files.push(routeTarget);
                directories.push(`addons/routes/${id}`);
            }
            const localeFiles = [];
            const localeRoot = path.join(root, "i18n", id, "locale");
            const localeRootStat = await lstatIfPresent(localeRoot);
            if (localeRootStat) {
                if (!localeRootStat.isDirectory() || localeRootStat.isSymbolicLink()) {
                    fail("INVALID_PATH", `Unsafe locale directory for plugin "${id}".`);
                }
                directories.push(`addons/i18n/${id}`, `addons/i18n/${id}/locale`);
                async function scanLocales(current, relative = "") {
                    for (const entry of await fsp.readdir(current, { withFileTypes: true })) {
                        validatePathSegment(entry.name, entry.name);
                        const child = relative ? `${relative}/${entry.name}` : entry.name;
                        const target = `addons/i18n/${id}/locale/${child}`;
                        const absolute = path.join(current, entry.name);
                        const stat = await fsp.lstat(absolute);
                        if (stat.isSymbolicLink()) {
                            fail("INVALID_PATH", `Symbolic links are not allowed: ${target}`);
                        }
                        if (stat.isDirectory()) {
                            directories.push(target);
                            await scanLocales(absolute, child);
                        } else if (stat.isFile() && /\.json$/i.test(entry.name)) {
                            if (stat.size > MAX_FILE_BYTES) {
                                fail("ARCHIVE_TOO_LARGE", `Plugin locale exceeds 25 MB: ${target}`);
                            }
                            expandedBytes += stat.size;
                            if (expandedBytes > MAX_EXPANDED_BYTES || files.length >= pluginCore.LIMITS.MAX_FILES) {
                                fail("ARCHIVE_TOO_LARGE", "Manually placed plugin exceeds file-count or expanded-size limits.");
                            }
                            files.push(target);
                            localeFiles.push(target);
                        } else {
                            fail("INVALID_I18N", `Plugin locale files must be JSON: ${target}`);
                        }
                    }
                }
                if (!metadata.permissions.includes("i18n")) {
                    fail("INVALID_METADATA", `Plugin "${id}" provides locale files but does not request i18n permission.`);
                }
                await scanLocales(localeRoot);
            }
            const uiTarget = entryTarget(metadata.ui);
            if (metadata.ui && !files.includes(uiTarget)) {
                fail("INVALID_ENTRY", `Plugin UI file is not present: ${uiTarget}`);
            }
            if (metadata.route && !routeTarget) {
                fail("INVALID_ENTRY", `Plugin route file is not present: ${metadata.route}`);
            }
            if (metadata.i18n && !localeFiles.length) {
                fail("INVALID_ENTRY", `Plugin locale directory is empty or missing: ${metadata.i18n}`);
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
                    ? overrideEntry.slice(0, overrideEntry.lastIndexOf("/")).slice("addons/".length)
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

        for (const root of roots) {
            const rootStat = await lstatIfPresent(root);
            if (!rootStat) continue;
            if (!rootStat.isDirectory() || rootStat.isSymbolicLink()) fail("UNSAFE_INSTALL_ROOT", `Unsafe plugin discovery root: ${root}`);
            for (const moduleName of modules) {
                const modulePath = path.join(root, moduleName);
                const moduleStat = await lstatIfPresent(modulePath);
                if (!moduleStat) continue;
                if (!moduleStat.isDirectory() || moduleStat.isSymbolicLink()) fail("UNSAFE_INSTALL_ROOT", `Unsafe plugin module directory: ${modulePath}`);
                for (const entry of await fsp.readdir(modulePath, { withFileTypes: true })) {
                    if (!entry.isDirectory() || entry.isSymbolicLink()) continue;
                    const candidates = [];
                    if (isPluginId(entry.name)) {
                        candidates.push({
                            id: entry.name,
                            directory: path.join(modulePath, entry.name),
                            basePath: `addons/${moduleName}/${entry.name}`,
                        });
                    }
                    for (const candidate of candidates) {
                        if (discovered.has(candidate.id)) continue;
                        try {
                            const record = await scanPackage(
                                root,
                                moduleName,
                                candidate.id,
                                candidate.directory,
                                candidate.basePath,
                            );
                            if (record) discovered.set(candidate.id, record);
                        } catch (error) {
                            discovered.set(candidate.id, {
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
        }
        return [...discovered.values()];
    }

    async function listRecords() {
        await ensurePluginRoots();
        const names = new Set(await fsp.readdir(infoRoot));
        const appInfoRoot = await getAppInfoRoot();
        if (appInfoRoot) {
            for (const name of await fsp.readdir(appInfoRoot)) names.add(name);
        }
        const records = [];
        const manualRecords = new Map(
            (await discoverManualRecords()).map((record) => [record.id_plugin, record]),
        );
        for (const record of manualRecords.values()) {
            const metadataName = `${record.id_plugin}.json`;
            if (names.has(metadataName)) continue;
            if (record.state === "ERROR") {
                records.push(record);
                names.add(metadataName);
                continue;
            }
            await writeRecord(record);
            names.add(metadataName);
        }
        for (const name of [...names].sort()) {
            const match = /^([a-z0-9_]+)\.json$/.exec(name);
            if (!match) continue;
            try {
                const record = await readRecord(match[1]);
                const supplemental = manualRecords.get(match[1]);
                records.push(
                    supplemental && supplemental.state !== "ERROR"
                        ? {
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
                          }
                        : record,
                );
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
                });
            }
        }
        return records;
    }

    async function writeRecord(record) {
        await ensurePluginRoots();
        const target = metadataPath(record.id_plugin);
        const temporary = path.join(
            infoRoot,
            `.${record.id_plugin}.${randomUUID()}.tmp`,
        );
        const backup = path.join(
            infoRoot,
            `.${record.id_plugin}.${randomUUID()}.bak`,
        );
        await fsp.writeFile(temporary, `${JSON.stringify(record, null, 2)}\n`, {
            flag: "wx",
        });

        let backedUp = false;
        try {
            const stat = await lstatIfPresent(target);
            if (stat) {
                if (!stat.isFile() || stat.isSymbolicLink()) {
                    fail("UNSAFE_INSTALL_ROOT", `Unsafe plugin metadata file: ${target}`);
                }
                await fsp.rename(target, backup);
                backedUp = true;
            }
            await fsp.rename(temporary, target);
            if (backedUp) await fsp.rm(backup, { force: true });
        } catch (error) {
            await fsp.rm(temporary, { force: true }).catch(() => {});
            if (backedUp && !(await lstatIfPresent(target))) {
                try {
                    await fsp.rename(backup, target);
                } catch (rollbackError) {
                    throw new PluginStoreError(
                        "METADATA_ROLLBACK_FAILED",
                        `Metadata update failed and could not restore its backup ${backup}: ${rollbackError.message}`,
                    );
                }
            }
            throw error;
        }
    }

    async function planArchive(buffer, expectedId) {
        return pluginCore.planArchive(buffer, {
            expectedId,
            appFolders: () => applicationDirectories(appRoot, pluginRoot),
        });
    }

    async function applyArchive(plan, existing) {
        await ensurePluginRoots();
        const id = plan.id_plugin;
        const stageName = `.staging-${id}-${randomUUID()}`;
        const stageRoot = path.join(pluginRoot, stageName);
        await fsp.mkdir(stageRoot);

        const oldFiles = new Set(existing ? existing.installedFiles : []);
        const stagedFiles = [];
        const backupPairs = [];
        const committedFiles = [];
        const removedDirectories = [];
        let extractedBytes = 0;
        let metadataBackedUp = false;
        let metadataWritten = false;
        let preserveStage = false;
        const currentMetadata = metadataPath(id);
        const backupMetadata = path.join(stageRoot, "backup-metadata.json");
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
            installedAt: existing
                ? existing.installedAt
                : new Date().toISOString(),
            updatedAt: new Date().toISOString(),
        };
        const recordStage = path.join(stageRoot, "new-metadata.json");

        try {
            for (const file of plan.files) {
                const stagedPath = resolveInside(stageRoot, `new/${file.target}`);
                await fsp.mkdir(path.dirname(stagedPath), { recursive: true });
                const contents = await file.entry.async("nodebuffer");
                if (
                    contents.length > MAX_FILE_BYTES ||
                    contents.length !== file.entry._data?.uncompressedSize
                ) {
                    fail("ARCHIVE_TOO_LARGE", `Invalid expanded file size: ${file.sourcePath}`);
                }
                extractedBytes += contents.length;
                if (extractedBytes > MAX_EXPANDED_BYTES) {
                    fail("ARCHIVE_TOO_LARGE", "Plugin ZIP exceeds the 100 MB expanded size limit.");
                }
                await fsp.writeFile(stagedPath, contents, { flag: "wx" });
                stagedFiles.push({ target: file.target, stagedPath });
            }
            await fsp.writeFile(recordStage, `${JSON.stringify(record, null, 2)}\n`, {
                flag: "wx",
            });

            for (const targetRel of plan.installedFiles) {
                const stat = await lstatInstalledTarget(targetRel);
                if (stat && (!oldFiles.has(targetRel) || !stat.isFile() || stat.isSymbolicLink())) {
                    fail(
                        "INSTALL_CONFLICT",
                        `Refusing to overwrite an unowned plugin file: ${targetRel}`,
                    );
                }
            }

            const oldTargets = [...oldFiles].sort();
            for (const targetRel of oldTargets) {
                const absolute = installedPath(targetRel);
                const stat = await lstatInstalledTarget(targetRel);
                if (!stat) continue;
                if (!stat.isFile() || stat.isSymbolicLink()) {
                    fail("UNSAFE_INSTALL_ROOT", `Unsafe installed plugin file: ${targetRel}`);
                }
                const backup = resolveInside(stageRoot, `backup/${targetRel}`);
                await fsp.mkdir(path.dirname(backup), { recursive: true });
                await fsp.rename(absolute, backup);
                backupPairs.push({ backup, absolute });
            }

            for (const directory of plan.installedDirectories) {
                await ensureSafeDirectory(
                    pluginRoot,
                    directory.slice("addons/".length),
                );
            }
            for (const { target, stagedPath } of stagedFiles) {
                const absolute = installedPath(target);
                const parent = path.relative(pluginRoot, path.dirname(absolute))
                    .split(path.sep)
                    .join("/");
                await ensureSafeDirectory(pluginRoot, parent);
                await fsp.rename(stagedPath, absolute);
                committedFiles.push(absolute);
            }
            for (const targetRel of (existing ? existing.installedDirectories : [])
                .filter((directory) => !plan.installedDirectories.includes(directory))
                .sort((left, right) => right.length - left.length)) {
                const target = installedPath(targetRel);
                const stat = await lstatInstalledTarget(targetRel);
                if (stat && (!stat.isDirectory() || stat.isSymbolicLink())) {
                    fail("UNSAFE_INSTALL_ROOT", `Unsafe installed plugin directory: ${targetRel}`);
                }
                if (stat && (await fsp.readdir(target)).length === 0) {
                    await fsp.rmdir(target);
                    removedDirectories.push(targetRel);
                }
            }

            const metadataStat = await lstatIfPresent(currentMetadata);
            if (metadataStat) {
                if (!metadataStat.isFile() || metadataStat.isSymbolicLink()) {
                    fail("UNSAFE_INSTALL_ROOT", `Unsafe plugin metadata file: ${currentMetadata}`);
                }
                await fsp.rename(currentMetadata, backupMetadata);
                metadataBackedUp = true;
            }
            await fsp.rename(recordStage, currentMetadata);
            metadataWritten = true;
            if (metadataBackedUp) await fsp.rm(backupMetadata, { force: true });
            return record;
        } catch (error) {
            const rollbackErrors = [];
            for (const file of committedFiles.reverse()) {
                try {
                    await fsp.rm(file, { force: true });
                } catch (rollbackError) {
                    rollbackErrors.push(rollbackError.message);
                }
            }
            for (const pair of backupPairs.reverse()) {
                try {
                    await fsp.mkdir(path.dirname(pair.absolute), { recursive: true });
                    if (await lstatIfPresent(pair.absolute)) {
                        throw new Error(`Cannot restore occupied path: ${pair.absolute}`);
                    }
                    await fsp.rename(pair.backup, pair.absolute);
                } catch (rollbackError) {
                    rollbackErrors.push(rollbackError.message);
                }
            }
            for (const targetRel of removedDirectories.reverse()) {
                try {
                    await ensureSafeDirectory(
                        pluginRoot,
                        targetRel.slice("addons/".length),
                    );
                } catch (rollbackError) {
                    rollbackErrors.push(rollbackError.message);
                }
            }
            try {
                if (metadataWritten) await fsp.rm(currentMetadata, { force: true });
                if (metadataBackedUp && !(await lstatIfPresent(currentMetadata))) {
                    await fsp.rename(backupMetadata, currentMetadata);
                }
            } catch (rollbackError) {
                rollbackErrors.push(rollbackError.message);
            }
            if (rollbackErrors.length) {
                preserveStage = true;
                throw new PluginStoreError(
                    "INSTALL_ROLLBACK_FAILED",
                    `Installation failed and rollback was incomplete. Recovery files remain at ${stageRoot}: ${rollbackErrors.join("; ")}`,
                );
            }
            throw error;
        } finally {
            if (!preserveStage) {
                try {
                    await fsp.rm(stageRoot, { recursive: true, force: true });
                } catch (cleanupError) {
                    console.error(
                        `[plugin:${id}] Unable to remove staging directory ${stageRoot}:`,
                        cleanupError,
                    );
                }
            }
        }
    }

    async function installArchive(buffer) {
        return serialize(async () => {
            await ensurePluginRoots();
            const plan = await planArchive(buffer);
            if (
                (await listRecords()).some(
                    (record) => record.id_plugin === plan.id_plugin,
                )
            ) {
                fail("DUPLICATE_PLUGIN_ID", `Plugin "${plan.id_plugin}" is already installed.`);
            }
            return applyArchive(plan, null);
        });
    }

    async function updateArchive(id, buffer) {
        return serialize(async () => {
            const existing = await readRecord(id);
            if (existing.enabled) {
                fail("PLUGIN_ENABLED", `Disable plugin "${id}" before updating it.`);
            }
            const dependents = await activeDependents(id);
            if (dependents.length) {
                fail(
                    "DEPENDENT_PLUGIN_ACTIVE",
                    `Disable active dependent plugins before updating "${id}": ${dependents.join(", ")}.`,
                );
            }
            const plan = await planArchive(buffer, id);
            const records = await listRecords();
            const installed = new Map(
                records.map((record) => [record.id_plugin, record]),
            );
            for (const [dependencyId, range] of Object.entries(plan.dependencies)) {
                const dependency = installed.get(dependencyId);
                if (!dependency || dependency.state === "ERROR") {
                    fail(
                        "DEPENDENCY_MISSING",
                        `Updated plugin "${id}" requires missing plugin "${dependencyId}" (${range}).`,
                    );
                }
                if (!semver.satisfies(dependency.version, range)) {
                    fail(
                        "DEPENDENCY_INCOMPATIBLE",
                        `Updated plugin "${id}" requires ${dependencyId} ${range}, but ${dependency.version} is installed.`,
                    );
                }
            }
            for (const dependent of records) {
                if (
                    dependent.id_plugin !== id &&
                    dependent.dependencies &&
                    dependent.dependencies[id] &&
                    !semver.satisfies(plan.version, dependent.dependencies[id])
                ) {
                    fail(
                        "DEPENDENCY_INCOMPATIBLE",
                        `Update would break ${dependent.id_plugin}: it requires ${id} ${dependent.dependencies[id]}.`,
                    );
                }
            }
            return applyArchive(plan, existing);
        });
    }

    async function getRecordMap() {
        const records = await listRecords();
        return new Map(records.map((record) => [record.id_plugin, record]));
    }

    function dependencyOrder(id, records, requireEnabled) {
        const order = [];
        const complete = new Set();
        const visiting = [];

        const visit = (pluginId) => {
            if (complete.has(pluginId)) return;
            if (visiting.includes(pluginId)) {
                const cycle = [...visiting.slice(visiting.indexOf(pluginId)), pluginId];
                fail("DEPENDENCY_CYCLE", `Circular plugin dependency: ${cycle.join(" -> ")}`);
            }
            const plugin = records.get(pluginId);
            if (!plugin) {
                fail("DEPENDENCY_MISSING", `Required plugin "${pluginId}" is not installed.`);
            }
            visiting.push(pluginId);
            for (const [dependencyId, range] of Object.entries(
                plugin.dependencies || {},
            ).sort(([a], [b]) => a.localeCompare(b))) {
                const dependency = records.get(dependencyId);
                if (!dependency) {
                    fail(
                        "DEPENDENCY_MISSING",
                        `Plugin "${pluginId}" requires missing plugin "${dependencyId}" (${range}).`,
                    );
                }
                if (!semver.satisfies(dependency.version, range)) {
                    fail(
                        "DEPENDENCY_INCOMPATIBLE",
                        `Plugin "${pluginId}" requires ${dependencyId} ${range}, but ${dependency.version} is installed.`,
                    );
                }
                if (requireEnabled && !dependency.enabled) {
                    fail(
                        "DEPENDENCY_DISABLED",
                        `Plugin "${pluginId}" requires disabled plugin "${dependencyId}".`,
                    );
                }
                visit(dependencyId);
            }
            visiting.pop();
            complete.add(pluginId);
            order.push(pluginId);
        };

        visit(id);
        return order;
    }

    async function planEnable(id) {
        if (!isPluginId(id)) fail("INVALID_PLUGIN_ID", "Invalid plugin ID.");
        const records = await getRecordMap();
        const order = dependencyOrder(id, records, false);
        return order.map((pluginId) => records.get(pluginId));
    }

    async function enabledPlan() {
        const records = await getRecordMap();
        const enabled = [...records.values()]
            .filter((record) => record.enabled)
            .sort((a, b) => a.id_plugin.localeCompare(b.id_plugin));
        const order = [];
        const errors = {};
        for (const record of enabled) {
            try {
                const resolved = dependencyOrder(record.id_plugin, records, true);
                for (const pluginId of resolved) {
                    if (!order.includes(pluginId)) order.push(pluginId);
                }
            } catch (error) {
                errors[record.id_plugin] = error.message;
            }
        }
        return { order, errors };
    }

    async function grantPermissions(id, permissions) {
        if (!Array.isArray(permissions)) {
            fail("INVALID_PERMISSION", "Permission grants must be an array.");
        }
        return serialize(async () => {
            const record = await readRecord(id);
            if (record.enabled) {
                fail("PLUGIN_ENABLED", "Disable the plugin before granting permissions.");
            }
            for (const permission of permissions) {
                if (!record.permissions.includes(permission)) {
                    fail(
                        "INVALID_PERMISSION",
                        `Plugin "${id}" did not request "${permission}".`,
                    );
                }
            }
            record.grantedPermissions = [
                ...new Set([...record.grantedPermissions, ...permissions]),
            ];
            await writeRecord(record);
            return record;
        });
    }

    async function approveActivation(id) {
        return serialize(async () => {
            const record = await readRecord(id);
            if (record.enabled) {
                fail("PLUGIN_ENABLED", "Disable the plugin before confirming activation.");
            }
            record.activationApproved = true;
            await writeRecord(record);
            return record;
        });
    }

    async function revokePermissions(id) {
        return serialize(async () => {
            const record = await readRecord(id);
            if (record.enabled) {
                fail("PLUGIN_ENABLED", "Disable the plugin before revoking permissions.");
            }
            record.grantedPermissions = [];
            await writeRecord(record);
            return record;
        });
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
            ].includes(
                state,
            )
        ) {
            fail("INVALID_PLUGIN_STATE", `Invalid plugin state: ${state}`);
        }
        return serialize(async () => {
            const record = await readRecord(id);
            if (
                (state === "LOADING" || state === "LOADED" || state === "ACTIVE") &&
                !record.activationApproved
            ) {
                fail(
                    "ACTIVATION_NOT_APPROVED",
                    `Plugin "${id}" has not been approved for activation.`,
                );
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
                    await writeRecord(record);
                }
                runtimeStates.set(id, { state: "LOADED", error: "" });
                return { ...record, state: "LOADED" };
            }
            runtimeStates.delete(id);
            record.state = state;
            record.error = state === "ERROR" ? message : "";
            if (state === "DISABLED" || state === "ERROR") record.enabled = false;
            record.updatedAt = new Date().toISOString();
            await writeRecord(record);
            return record;
        });
    }

    async function disablePlan(id) {
        const records = await getRecordMap();
        const target = records.get(id);
        if (!target) fail("PLUGIN_NOT_FOUND", `Plugin "${id}" is not installed.`);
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
                .sort((a, b) => a.id_plugin.localeCompare(b.id_plugin));
            for (const dependent of dependents) visit(dependent.id_plugin);
            order.push(pluginId);
        };
        visit(id);
        return order;
    }

    async function activeDependents(id) {
        const records = await getRecordMap();
        return [...records.values()]
            .filter(
                (record) =>
                    record.enabled &&
                    record.id_plugin !== id &&
                    Object.prototype.hasOwnProperty.call(
                        record.dependencies || {},
                        id,
                    ),
            )
            .map((record) => record.id_plugin);
    }

    async function uninstall(id) {
        return serialize(async () => {
            const record = await readRecord(id);
            if (record.manuallyPlaced) {
                fail(
                    "MANUAL_PLUGIN",
                    `Remove the files for manually placed plugin "${id}" from the addons folder instead.`,
                );
            }
            if (record.enabled) {
                fail("PLUGIN_ENABLED", `Disable plugin "${id}" before uninstalling it.`);
            }
            const dependents = await activeDependents(id);
            if (dependents.length) {
                fail(
                    "DEPENDENT_PLUGIN_ACTIVE",
                    `Cannot uninstall "${id}" while active plugins depend on it: ${dependents.join(", ")}.`,
                );
            }
            const ownedFiles = record.installedFiles.map((targetRel) => ({
                targetRel,
                target: installedPath(targetRel),
            }));
            for (const { targetRel, target } of ownedFiles) {
                const stat = await lstatInstalledTarget(targetRel);
                if (stat && (!stat.isFile() || stat.isSymbolicLink())) {
                    fail("UNSAFE_INSTALL_ROOT", `Unsafe installed plugin file: ${targetRel}`);
                }
            }
            const ownedDirectories = record.installedDirectories
                .slice()
                .sort((a, b) => b.length - a.length)
                .map((targetRel) => ({ targetRel, target: installedPath(targetRel) }));
            for (const { targetRel, target } of ownedDirectories) {
                const stat = await lstatInstalledTarget(targetRel);
                if (stat && (!stat.isDirectory() || stat.isSymbolicLink())) {
                    fail("UNSAFE_INSTALL_ROOT", `Unsafe plugin directory: ${targetRel}`);
                }
            }
            const metadata = metadataPath(id);
            const dataPath = path.join(userDataRoot, "addons", `${id}.json`);
            const dataStat = await lstatIfPresent(dataPath);
            if (dataStat) {
                if (!dataStat.isFile() || dataStat.isSymbolicLink()) {
                    fail("UNSAFE_INSTALL_ROOT", `Unsafe plugin data file: ${dataPath}`);
                }
            }
            const stageRoot = path.join(pluginRoot, `.uninstall-${id}-${randomUUID()}`);
            await fsp.mkdir(stageRoot);
            const moved = [];
            const removedDirectories = [];
            let preserveStage = false;
            try {
                for (const { targetRel, target } of ownedFiles) {
                    if (!(await lstatIfPresent(target))) continue;
                    const backup = resolveInside(stageRoot, `files/${targetRel}`);
                    await fsp.mkdir(path.dirname(backup), { recursive: true });
                    await fsp.rename(target, backup);
                    moved.push({ backup, target });
                }
                for (const [source, backupName] of [
                    [metadata, "metadata.json"],
                    [dataPath, "data.json"],
                ]) {
                    if (!(await lstatIfPresent(source))) continue;
                    const backup = path.join(stageRoot, backupName);
                    await fsp.rename(source, backup);
                    moved.push({ backup, target: source });
                }
                for (const { targetRel, target } of ownedDirectories) {
                    const stat = await lstatIfPresent(target);
                    if (stat && (await fsp.readdir(target)).length === 0) {
                        await fsp.rmdir(target);
                        removedDirectories.push(targetRel);
                    }
                }
            } catch (error) {
                const rollbackErrors = [];
                for (const item of moved.reverse()) {
                    try {
                        await fsp.mkdir(path.dirname(item.target), { recursive: true });
                        if (!(await lstatIfPresent(item.target))) {
                            await fsp.rename(item.backup, item.target);
                        }
                    } catch (rollbackError) {
                        rollbackErrors.push(rollbackError.message);
                    }
                }
                for (const targetRel of removedDirectories.reverse()) {
                    try {
                        await ensureSafeDirectory(
                            pluginRoot,
                            targetRel.slice("addons/".length),
                        );
                    } catch (rollbackError) {
                        rollbackErrors.push(rollbackError.message);
                    }
                }
                preserveStage = rollbackErrors.length > 0;
                if (preserveStage) {
                    fail(
                        "UNINSTALL_ROLLBACK_FAILED",
                        `Uninstall failed and rollback was incomplete. Recovery files remain at ${stageRoot}: ${rollbackErrors.join("; ")}`,
                    );
                }
                throw error;
            } finally {
                if (!preserveStage) {
                    try {
                        await fsp.rm(stageRoot, { recursive: true, force: true });
                    } catch (cleanupError) {
                        console.error(
                            `[plugin:${id}] Unable to remove uninstall backup ${stageRoot}:`,
                            cleanupError,
                        );
                    }
                }
            }
            return { id_plugin: id, uninstalled: true };
        });
    }

    async function assertPermission(id, permission) {
        const record = await readRecord(id);
        if (
            !record.enabled &&
            record.state !== "LOADING" &&
            record.state !== "LOADED"
        ) {
            fail("PLUGIN_DISABLED", `Plugin "${id}" is not active.`);
        }
        if (!record.grantedPermissions.includes(permission)) {
            fail(
                "PERMISSION_DENIED",
                `Plugin "${id}" has not been granted the "${permission}" permission.`,
            );
        }
        return record;
    }

    async function readPluginEntry(id) {
        const record = await readRecord(id);
        if (
            !record.activationApproved ||
            record.state !== "LOADING" ||
            record.runtime !== "sandbox-worker-v1" ||
            record.overrideEntryTarget ||
            typeof record.entryTarget !== "string" ||
            !/\.js$/i.test(record.entryTarget)
        ) {
            fail(
                "PLUGIN_INCOMPATIBLE",
                `Plugin "${id}" is not approved for the sandbox runtime.`,
            );
        }
        const installedStat = await lstatInstalledTarget(record.entryTarget);
        const appStat = installedStat
            ? null
            : await lstatAppTarget(record.entryTarget);
        const stat = installedStat || appStat;
        if (!stat || !stat.isFile() || stat.isSymbolicLink()) {
            fail(
                "INVALID_PLUGIN_ENTRY",
                `Plugin "${id}" entry file is missing or unsafe.`,
            );
        }
        if (stat.size > 2 * 1024 * 1024) {
            fail("PLUGIN_ENTRY_TOO_LARGE", `Plugin "${id}" entry exceeds the 2 MB limit.`);
        }
        const entryPath = installedStat
            ? installedPath(record.entryTarget)
            : resolveInside(
                  record.entryTarget.startsWith("addons/")
                      ? path.dirname(appPluginRoot)
                      : appRoot,
                  record.entryTarget,
              );

        const source = await fsp.readFile(entryPath, "utf8");
        if (Buffer.byteLength(source, "utf8") > 2 * 1024 * 1024) {
            fail("PLUGIN_ENTRY_TOO_LARGE", `Plugin "${id}" entry exceeds the 2 MB limit.`);
        }
        return source;
    }

    async function readPluginData(id, key) {
        if (typeof key !== "string" || !key || key.length > 200) {
            fail("INVALID_DATA_KEY", "Plugin data keys must be non-empty strings.");
        }
        await assertPermission(id, "storage");
        const dataPath = path.join(userDataRoot, "addons", `${id}.json`);
        const stat = await lstatIfPresent(dataPath);
        if (!stat) return null;
        if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 5 * 1024 * 1024) {
            fail("INVALID_PLUGIN_DATA", `Plugin "${id}" data file is unsafe or too large.`);
        }
        let data;
        try {
            data = JSON.parse(await fsp.readFile(dataPath, "utf8"));
        } catch (error) {
            fail("INVALID_PLUGIN_DATA", `Unable to read plugin data: ${error.message}`);
        }
        return Object.prototype.hasOwnProperty.call(data, key) ? data[key] : null;
    }

    async function writePluginData(id, key, value) {
        if (
            typeof key !== "string" ||
            !key ||
            key.length > 200 ||
            ["__proto__", "constructor", "prototype"].includes(key)
        ) {
            fail("INVALID_DATA_KEY", "Plugin data keys must be non-empty strings.");
        }
        return serialize(async () => {
            await assertPermission(id, "storage");
            let serialized;
            const dataFile = path.join(userDataRoot, "addons", `${id}.json`);
            try {
                const dataStat = await lstatIfPresent(dataFile);
                if (dataStat && (!dataStat.isFile() || dataStat.isSymbolicLink())) {
                    fail("UNSAFE_INSTALL_ROOT", `Unsafe plugin data file: ${dataFile}`);
                }
                const existing = Object.assign(
                    Object.create(null),
                    dataStat ? JSON.parse(await fsp.readFile(dataFile, "utf8")) : {},
                );
                const encodedValue = JSON.stringify(value);
                if (typeof encodedValue !== "string") {
                    fail("INVALID_PLUGIN_DATA", "Plugin data must be JSON serializable.");
                }
                existing[key] = JSON.parse(encodedValue);
                serialized = JSON.stringify(existing);
                if (typeof serialized !== "string") {
                    fail("INVALID_PLUGIN_DATA", "Plugin data must be JSON serializable.");
                }
            } catch (error) {
                if (error instanceof PluginStoreError) throw error;
                fail("INVALID_PLUGIN_DATA", `Unable to serialize plugin data: ${error.message}`);
            }
            if (Buffer.byteLength(serialized, "utf8") > 5 * 1024 * 1024) {
                fail("PLUGIN_DATA_TOO_LARGE", "Plugin data exceeds the 5 MB limit.");
            }
            await fsp.mkdir(path.join(userDataRoot, "addons"), { recursive: true });
            const dataDirectory = await fsp.lstat(
                path.join(userDataRoot, "addons"),
            );
            if (!dataDirectory.isDirectory() || dataDirectory.isSymbolicLink()) {
                fail("UNSAFE_INSTALL_ROOT", "The plugin data directory is unsafe.");
            }
            const temporary = `${dataFile}.${randomUUID()}.tmp`;
            const backup = `${dataFile}.${randomUUID()}.bak`;
            await fsp.writeFile(temporary, serialized, { flag: "wx" });
            let backedUp = false;
            try {
                if (await lstatIfPresent(dataFile)) {
                    await fsp.rename(dataFile, backup);
                    backedUp = true;
                }
                await fsp.rename(temporary, dataFile);
                if (backedUp) await fsp.rm(backup, { force: true });
            } catch (error) {
                await fsp.rm(temporary, { force: true }).catch(() => {});
                if (backedUp && !(await lstatIfPresent(dataFile))) {
                    try {
                        await fsp.rename(backup, dataFile);
                    } catch (rollbackError) {
                        throw new PluginStoreError(
                            "PLUGIN_DATA_ROLLBACK_FAILED",
                            `Plugin data write failed and could not restore ${backup}: ${rollbackError.message}`,
                        );
                    }
                }
                throw error;
            }
            return true;
        });
    }

    return Object.freeze({
        list: listRecords,
        installArchive,
        updateArchive,
        planEnable,
        enabledPlan,
        grantPermissions,
        approveActivation,
        revokePermissions,
        setState,
        disablePlan,
        activeDependents,
        uninstall,
        readPluginEntry,
        readPluginData,
        writePluginData,
        discoverApplicationDirectories: () =>
            [...applicationDirectories(appRoot, pluginRoot)].sort(),
    });
}

function registerPluginIpc({
    ipcMain,
    dialog,
    appRoot = path.join(__dirname, "..", ".."),
    userDataRoot,
    getWindow = () => null,
}) {
    const store = createPluginStore({ appRoot, userDataRoot });

    ipcMain.handle("plugins:list", () => store.list());
    ipcMain.handle("plugins:install", async () => {
        const selection = await dialog.showOpenDialog(getWindow(), {
            title: "Install Plugin ZIP",
            properties: ["openFile"],
            filters: [{ name: "Plugin ZIP", extensions: ["zip"] }],
        });
        if (selection.canceled || !selection.filePaths[0]) return null;
        const stat = await fsp.stat(selection.filePaths[0]);
        if (!stat.isFile() || stat.size > MAX_ARCHIVE_BYTES) {
            fail("ARCHIVE_TOO_LARGE", "Plugin ZIP must be a file no larger than 25 MB.");
        }
        const buffer = await fsp.readFile(selection.filePaths[0]);
        return store.installArchive(buffer);
    });
    ipcMain.handle("plugins:update", async (_event, id) => {
        if (!isPluginId(id)) fail("INVALID_PLUGIN_ID", "Invalid plugin ID.");
        const selection = await dialog.showOpenDialog(getWindow(), {
            title: `Update Plugin ${id}`,
            properties: ["openFile"],
            filters: [{ name: "Plugin ZIP", extensions: ["zip"] }],
        });
        if (selection.canceled || !selection.filePaths[0]) return null;
        const stat = await fsp.stat(selection.filePaths[0]);
        if (!stat.isFile() || stat.size > MAX_ARCHIVE_BYTES) {
            fail("ARCHIVE_TOO_LARGE", "Plugin ZIP must be a file no larger than 25 MB.");
        }
        const buffer = await fsp.readFile(selection.filePaths[0]);
        return store.updateArchive(id, buffer);
    });
    ipcMain.handle("plugins:plan-enable", async (_event, id) => {
        const plan = await store.planEnable(id);
        for (const plugin of plan) {
            const missing = plugin.permissions.filter(
                (permission) => !plugin.grantedPermissions.includes(permission),
            );
            if (!missing.length && plugin.activationApproved) continue;
            const response = await dialog.showMessageBox(getWindow(), {
                type: "warning",
                title: `Plugin permissions: ${plugin.name}`,
                message: missing.length
                    ? `Allow ${plugin.name} to use the following capabilities?`
                    : `Activate ${plugin.name}?`,
                detail: `Plugin ID: ${plugin.id_plugin}\n\nRequested: ${plugin.permissions.join(", ") || "none"}\n\n${missing.length ? `Not yet granted: ${missing.join(", ")}\n\n` : ""}Plugin code runs in an isolated Worker. Supported host capabilities are mediated by permissions; unsupported APIs are unavailable.`,
                buttons: [missing.length ? "Allow and continue" : "Activate", "Cancel"],
                defaultId: 1,
                cancelId: 1,
                noLink: true,
            });
            if (response.response !== 0) {
                fail(
                    "PERMISSION_DENIED",
                    `Activation canceled because permissions were not approved for "${plugin.id_plugin}".`,
                );
            }
            if (missing.length) {
                await store.grantPermissions(plugin.id_plugin, missing);
            }
            await store.approveActivation(plugin.id_plugin);
        }
        return store.planEnable(id);
    });
    ipcMain.handle("plugins:enabled-plan", () => store.enabledPlan());
    ipcMain.handle("plugins:set-state", (_event, id, state, error) =>
        store.setState(id, state, error),
    );
    ipcMain.handle("plugins:read-entry", (_event, id) =>
        store.readPluginEntry(id),
    );
    ipcMain.handle("plugins:plan-disable", async (_event, id) => {
        const pluginIds = await store.disablePlan(id);
        const dependents = pluginIds.filter((pluginId) => pluginId !== id);
        if (!dependents.length) return { canceled: false, pluginIds };
        const response = await dialog.showMessageBox(getWindow(), {
            type: "warning",
            title: "Disable dependent plugins?",
            message: `The following active plugins depend on ${id}:`,
            detail: dependents.join(", "),
            buttons: ["Disable all", "Cancel"],
            defaultId: 1,
            cancelId: 1,
            noLink: true,
        });
        return {
            canceled: response.response !== 0,
            pluginIds,
        };
    });
    ipcMain.handle("plugins:uninstall", async (_event, id) => {
        const plugin = (await store.list()).find((item) => item.id_plugin === id);
        if (!plugin) fail("PLUGIN_NOT_FOUND", `Plugin "${id}" is not installed.`);
        const response = await dialog.showMessageBox(getWindow(), {
            type: "warning",
            title: `Uninstall ${plugin.name}?`,
            message: `Remove ${plugin.name} and its installed files?`,
            detail: "Plugin-scoped data will also be deleted. Files not owned by the plugin package are preserved.",
            buttons: ["Uninstall", "Cancel"],
            defaultId: 1,
            cancelId: 1,
            noLink: true,
        });
        if (response.response !== 0) return null;
        return store.uninstall(id);
    });
    ipcMain.handle("plugins:revoke-permissions", async (_event, id) => {
        const plugin = (await store.list()).find((item) => item.id_plugin === id);
        if (!plugin) fail("PLUGIN_NOT_FOUND", `Plugin "${id}" is not installed.`);
        const response = await dialog.showMessageBox(getWindow(), {
            type: "warning",
            title: `Revoke permissions for ${plugin.name}?`,
            message: "Revoke all currently granted permissions?",
            detail: "The plugin must be disabled first. Permission grants are not restored automatically.",
            buttons: ["Revoke", "Cancel"],
            defaultId: 1,
            cancelId: 1,
            noLink: true,
        });
        if (response.response !== 0) return null;
        if (plugin.enabled) fail("PLUGIN_ENABLED", "Disable the plugin before revoking permissions.");
        return store.revokePermissions(id);
    });
    ipcMain.handle("plugins:read-data", (_event, id, key) =>
        store.readPluginData(id, key),
    );
    ipcMain.handle("plugins:write-data", (_event, id, key, value) =>
        store.writePluginData(id, key, value),
    );
    return store;
}

module.exports = {
    PERMISSIONS: [...PERMISSIONS],
    PluginStoreError,
    createPluginStore,
    registerPluginIpc,
    validateMetadata,
    normalizeArchivePath,
};
