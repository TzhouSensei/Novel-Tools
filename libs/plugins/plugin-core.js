(function (root, factory) {
    const createPluginCore = factory();
    if (typeof module !== "undefined" && module.exports) {
        module.exports = createPluginCore;
    } else {
        root.PluginCore = createPluginCore;
    }
})(globalThis, function () {
    "use strict";

    const RESERVED_PLUGIN_FOLDERS = [
        "custom",
        "i18n",
        "info",
        "override",
        "routes",
    ];
    const PERMISSIONS = [
        "ui",
        "storage",
        "routes",
        "i18n",
        "network",
        "override",
    ];
    const LIMITS = Object.freeze({
        MAX_ARCHIVE_BYTES: 25 * 1024 * 1024,
        MAX_EXPANDED_BYTES: 100 * 1024 * 1024,
        MAX_FILE_BYTES: 25 * 1024 * 1024,
        MAX_FILES: 1500,
        MAX_METADATA_BYTES: 64 * 1024,
    });

    class PluginCoreError extends Error {
        constructor(code, message) {
            super(message);
            this.name = "PluginCoreError";
            this.code = code;
        }
    }

    function createPluginCore({ JSZip, semver, fail } = {}) {
        const raise =
            fail ||
            ((code, message) => {
                throw new PluginCoreError(code, message);
            });
        const reservedFolders = new Set(RESERVED_PLUGIN_FOLDERS);
        const permissions = new Set(PERMISSIONS);

        function isPluginId(value) {
            return typeof value === "string" && /^[a-z0-9_]+$/.test(value);
        }

        function validatePathSegment(segment, archivePath) {
            if (
                !segment ||
                segment === "." ||
                segment === ".." ||
                /[<>:"|?*#%\x00-\x1f]/.test(segment) ||
                /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(segment)
            ) {
                raise("INVALID_PATH", `Unsafe path in plugin ZIP: ${archivePath}`);
            }
        }

        function normalizeArchivePath(value) {
            if (
                typeof value !== "string" ||
                !value ||
                value.includes("\\") ||
                value.includes("\0") ||
                value.startsWith("/") ||
                /^[a-z]:/i.test(value)
            ) {
                raise("INVALID_PATH", `Unsafe plugin path: ${String(value)}`);
            }

            const pathValue = value.endsWith("/") ? value.slice(0, -1) : value;
            const parts = pathValue.split("/");
            parts.forEach((part) => validatePathSegment(part, value));
            return parts.join("/");
        }

        function validateDependencyMap(value, field) {
            if (value === undefined) return {};
            if (!value || typeof value !== "object" || Array.isArray(value)) {
                raise("INVALID_METADATA", `"${field}" must be an object.`);
            }

            const result = {};
            for (const [id, range] of Object.entries(value)) {
                if (
                    !isPluginId(id) ||
                    typeof range !== "string" ||
                    !semver ||
                    !semver.validRange(range)
                ) {
                    raise(
                        "INVALID_METADATA",
                        `"${field}" contains an invalid plugin ID or version range.`,
                    );
                }
                Object.defineProperty(result, id, {
                    value: range,
                    enumerable: true,
                    configurable: true,
                    writable: true,
                });
            }
            return result;
        }

        function validateMetadata(value) {
            if (!value || typeof value !== "object" || Array.isArray(value)) {
                raise("INVALID_METADATA", "META.json must contain a JSON object.");
            }

            const name = typeof value.name === "string" ? value.name.trim() : "";
            if (!name || name.length > 120) {
                raise(
                    "INVALID_METADATA",
                    '"name" must be a non-empty string (max 120 characters).',
                );
            }
            const id = value.id_plugin === undefined ? value.id : value.id_plugin;
            if (
                !isPluginId(id) ||
                (value.id !== undefined && value.id_plugin !== undefined && value.id !== value.id_plugin)
            ) {
                raise(
                    "INVALID_METADATA",
                    '"id" and "id_plugin" must identify the same plugin using lowercase letters, numbers, and underscores.',
                );
            }

            const version =
                typeof value.version === "string" && semver
                    ? semver.valid(value.version)
                    : null;
            if (!version) {
                raise("INVALID_METADATA", '"version" must be a valid semantic version.');
            }

            const desc = value.desc === undefined ? "" : value.desc;
            if (typeof desc !== "string" || desc.length > 5000) {
                raise("INVALID_METADATA", '"desc" must be a string (max 5000 characters).');
            }

            const runtime = value.runtime === undefined ? "" : value.runtime;
            if (typeof runtime !== "string" || runtime.length > 64) {
                raise(
                    "INVALID_METADATA",
                    '"runtime" must be a string no longer than 64 characters.',
                );
            }

            const requestedPermissions =
                value.permissions === undefined ? [] : value.permissions;
            if (
                !Array.isArray(requestedPermissions) ||
                requestedPermissions.some(
                    (permission) =>
                        typeof permission !== "string" ||
                        !permissions.has(permission),
                )
            ) {
                raise(
                    "INVALID_METADATA",
                    '"permissions" contains an unsupported permission.',
                );
            }

            const metadata = {
                name,
                id,
                id_plugin: id,
                desc,
                version,
                dependencies: validateDependencyMap(
                    value.dependencies,
                    "dependencies",
                ),
                optionalDependencies: validateDependencyMap(
                    value.optionalDependencies,
                    "optionalDependencies",
                ),
                permissions: [...new Set(requestedPermissions)],
                runtime,
            };

            for (const field of ["entry", "overrideEntry"]) {
                if (value[field] === undefined) continue;
                const entry = value[field];
                const relativeEntry = typeof entry === "string"
                    ? entry.replace(/^\.\//, "")
                    : "";
                if (
                    typeof entry !== "string" ||
                    !entry ||
                    entry.includes("\\") ||
                    entry.includes("\0") ||
                    relativeEntry.split("/").some((part) => !part || part === ".." || part === ".")
                ) {
                    raise(
                        "INVALID_METADATA",
                        `"${field}" must be a safe plugin-relative path or a path under plugins/.`,
                    );
                }
                const normalizedEntry = entry.startsWith("plugins/")
                    ? normalizeArchivePath(entry)
                    : relativeEntry;
                if (!/\.(?:mjs|js)$/i.test(normalizedEntry)) {
                    raise("INVALID_METADATA", `"${field}" must point to a JavaScript file.`);
                }
                if (
                    field === "overrideEntry" &&
                    !metadata.permissions.includes("override")
                ) {
                    raise(
                        "INVALID_METADATA",
                        'A plugin providing "overrideEntry" must request the "override" permission.',
                    );
                }
                metadata[field] = entry;
            }

            if (value.ui !== undefined) {
                const ui = value.ui;
                const relativeUi = typeof ui === "string"
                    ? ui.replace(/^\.\//, "")
                    : "";
                if (
                    typeof ui !== "string" ||
                    !ui ||
                    ui.includes("\\") ||
                    ui.includes("\0") ||
                    relativeUi.split("/").some((part) => !part || part === ".." || part === ".")
                ) {
                    raise("INVALID_METADATA", '"ui" must be a safe plugin-relative HTML path.');
                }
                const normalizedUi = ui.startsWith("plugins/")
                    ? normalizeArchivePath(ui)
                    : relativeUi;
                if (!/\.html?$/i.test(normalizedUi)) {
                    raise("INVALID_METADATA", '"ui" must point to an HTML file.');
                }
                metadata.ui = ui;
            }

            const routePath = `routes/${id}/route.js`;
            if (value.route !== undefined) {
                const route = value.route;
                if (
                    route !== routePath &&
                    route !== `../../${routePath}` &&
                    route !== `plugins/${routePath}`
                ) {
                    raise(
                        "INVALID_METADATA",
                        `"route" must point to ${routePath}.`,
                    );
                }
                metadata.route = route;
            }

            const i18nPath = `i18n/${id}/locale`;
            if (value.i18n !== undefined) {
                if (typeof value.i18n !== "string") {
                    raise("INVALID_METADATA", '"i18n" must be a directory path.');
                }
                const i18n = value.i18n.replace(/\/$/, "");
                if (
                    i18n !== i18nPath &&
                    i18n !== `../../${i18nPath}` &&
                    i18n !== `plugins/${i18nPath}`
                ) {
                    raise(
                        "INVALID_METADATA",
                        `"i18n" must point to ${i18nPath}.`,
                    );
                }
                metadata.i18n = value.i18n;
            }

            return metadata;
        }

        function isSymlinkEntry(entry) {
            const permissions = entry.unixPermissions;
            const mode =
                typeof permissions === "string"
                    ? Number.parseInt(permissions, 8)
                    : permissions;
            return Number.isInteger(mode) && (mode & 0xf000) === 0xa000;
        }

        function isOwnedTarget(target, id) {
            const parts = target.split("/");
            return (
                parts[0] === "plugins" &&
                ((parts[1] === "custom" &&
                    (parts[2] === id || parts[3] === id)) ||
                    (parts[1] === "i18n" && parts[2] === id) ||
                    (parts[1] === "routes" && parts[2] === id) ||
                    (parts[1] === "override" && parts[2] === id) ||
                    (!reservedFolders.has(parts[1]) && parts[2] === id))
            );
        }

        function mapArchiveTarget(sourcePath, id, appFolders) {
            const parts = sourcePath.split("/");
            if (parts[0] !== "plugins" || parts.length < 2) {
                raise(
                    "INVALID_ARCHIVE",
                    `Plugin files must be inside plugins/: ${sourcePath}`,
                );
            }

            const folder = parts[1];
            const remaining = parts.slice(2);
            if (folder === "i18n") {
                if (remaining[0] === "locale") remaining.shift();
                if (remaining.length === 0) return `plugins/i18n/${id}/locale`;
                return `plugins/i18n/${id}/locale/${remaining.join("/")}`;
            }
            if (folder === "routes" || folder === "override") {
                return `plugins/${folder}/${id}${remaining.length ? `/${remaining.join("/")}` : ""}`;
            }
            if (!reservedFolders.has(folder) && appFolders.has(folder)) {
                return `plugins/${folder}/${id}${remaining.length ? `/${remaining.join("/")}` : ""}`;
            }
            return `plugins/custom/${folder}/${id}${remaining.length ? `/${remaining.join("/")}` : ""}`;
        }

        function byteLength(value) {
            return new TextEncoder().encode(value).length;
        }

        async function planArchive(buffer, { expectedId, appFolders } = {}) {
            if (
                !(buffer instanceof ArrayBuffer) &&
                !ArrayBuffer.isView(buffer)
            ) {
                raise("INVALID_ARCHIVE", "The selected file is empty or not a ZIP archive.");
            }
            const compressedSize = ArrayBuffer.isView(buffer)
                ? buffer.byteLength
                : buffer.byteLength;
            if (compressedSize === 0) {
                raise("INVALID_ARCHIVE", "The selected file is empty or not a ZIP archive.");
            }
            if (compressedSize > LIMITS.MAX_ARCHIVE_BYTES) {
                raise(
                    "ARCHIVE_TOO_LARGE",
                    "Plugin ZIP exceeds the 25 MB compressed size limit.",
                );
            }
            if (!JSZip || typeof JSZip.loadAsync !== "function") {
                throw new TypeError("A ZIP reader must be provided to Plugin Core.");
            }

            let archive;
            try {
                archive = await JSZip.loadAsync(buffer);
            } catch (error) {
                raise("INVALID_ARCHIVE", `Unable to read plugin ZIP: ${error.message}`);
            }

            const entries = Object.values(archive.files);
            if (entries.length > LIMITS.MAX_FILES) {
                raise(
                    "ARCHIVE_TOO_LARGE",
                    `Plugin ZIP exceeds the ${LIMITS.MAX_FILES} entry limit.`,
                );
            }
            const archiveEntries = entries.map((entry) => {
                const rawName = entry.unsafeOriginalName || entry.name;
                if (rawName !== entry.name) {
                    raise("INVALID_PATH", `Ambiguous ZIP entry name: ${rawName}`);
                }
                return {
                    entry,
                    sourcePath: normalizeArchivePath(rawName),
                };
            });
            const rootMetadata = archiveEntries.filter(
                ({ entry, sourcePath }) =>
                    !entry.dir &&
                    (sourcePath === "META.json" || sourcePath === "manifest.json"),
            );
            const customMetadata = archiveEntries.filter(
                ({ entry, sourcePath }) =>
                    !entry.dir &&
                    /^(?:plugins\/)?custom\/[a-z0-9_]+\/(?:META|manifest)\.json$/i.test(
                        sourcePath,
                    ),
            );
            const metadataCandidates = rootMetadata.length
                ? rootMetadata
                : customMetadata;
            if (metadataCandidates.length !== 1) {
                raise(
                    "INVALID_METADATA",
                    'Plugin ZIP must contain one "META.json" or "manifest.json" file at its root or in custom/<id>/.',
                );
            }
            const { entry: metadataEntry, sourcePath: metadataSourcePath } =
                metadataCandidates[0];
            const metadataPrefix = metadataSourcePath.includes("/")
                ? metadataSourcePath.slice(0, metadataSourcePath.lastIndexOf("/"))
                : "";
            if (
                metadataPrefix &&
                !/^(?:plugins\/)?custom\/[a-z0-9_]+$/.test(metadataPrefix)
            ) {
                raise("INVALID_METADATA", "Plugin metadata must be inside custom/<id>/.");
            }

            const metadataSize = metadataEntry._data?.uncompressedSize;
            if (
                Number.isFinite(metadataSize) &&
                metadataSize > LIMITS.MAX_METADATA_BYTES
            ) {
                raise("INVALID_METADATA", "META.json exceeds the 64 KB size limit.");
            }

            let metadata;
            try {
                const metadataText = await metadataEntry.async("string");
                if (byteLength(metadataText) > LIMITS.MAX_METADATA_BYTES) {
                    raise("INVALID_METADATA", "META.json exceeds the 64 KB size limit.");
                }
                metadata = validateMetadata(JSON.parse(metadataText));
            } catch (error) {
                if (error && error.code) throw error;
                raise("INVALID_METADATA", `Unable to parse META.json: ${error.message}`);
            }
            if (
                metadataPrefix &&
                metadataPrefix.split("/").pop() !== metadata.id_plugin
            ) {
                raise(
                    "INVALID_METADATA",
                    `Plugin folder "${metadataPrefix.split("/").pop()}" does not match metadata ID "${metadata.id_plugin}".`,
                );
            }
            if (expectedId && metadata.id_plugin !== expectedId) {
                raise(
                    "PLUGIN_ID_MISMATCH",
                    `Update archive ID "${metadata.id_plugin}" does not match "${expectedId}".`,
                );
            }

            const discoveredFolders =
                typeof appFolders === "function"
                    ? await appFolders()
                    : appFolders;
            const availableFolders =
                discoveredFolders instanceof Set
                    ? discoveredFolders
                    : new Set(discoveredFolders || []);
            const files = [];
            const directories = new Set();
            const sourceTargets = {};
            const targets = new Set();
            const foldedTargets = new Set();
            let expandedBytes = 0;

            function mapSourceTarget(sourcePath, entry) {
                if (sourcePath === metadataSourcePath) {
                    if (metadataPrefix) {
                        return `plugins/${metadataSourcePath}`;
                    }
                    return `plugins/custom/${metadata.id_plugin}/${sourcePath}`;
                }
                if (/^(?:plugins\/)?custom\/[a-z0-9_]+\/(?:META|manifest)\.json$/i.test(sourcePath)) {
                    return `plugins/${sourcePath.replace(/^plugins\//, "")}`;
                }
                if (
                    sourcePath === `info/${metadata.id_plugin}.json` ||
                    sourcePath === `plugins/info/${metadata.id_plugin}.json`
                ) {
                    return null;
                }
                if (
                    entry.dir &&
                    ["custom", "info", "routes", "i18n", "plugins", "plugins/custom", "plugins/info", "plugins/routes", "plugins/i18n"].includes(sourcePath)
                ) {
                    return null;
                }
                if (sourcePath === "route.js") {
                    return `plugins/routes/${metadata.id_plugin}/route.js`;
                }
                if (
                    sourcePath === `custom/${metadata.id_plugin}` ||
                    sourcePath === `plugins/custom/${metadata.id_plugin}`
                ) {
                    return `plugins/custom/${metadata.id_plugin}`;
                }
                const distributedPrefix = `custom/${metadata.id_plugin}/`;
                const pluginDistributedPrefix = `plugins/${distributedPrefix}`;
                if (sourcePath.startsWith(distributedPrefix)) {
                    return `plugins/${sourcePath}`;
                }
                if (sourcePath.startsWith(pluginDistributedPrefix)) {
                    return sourcePath;
                }
                for (const folder of ["routes", "i18n"]) {
                    const prefix = `${folder}/${metadata.id_plugin}/`;
                    const pluginPrefix = `plugins/${prefix}`;
                    if (sourcePath.startsWith(prefix)) return `plugins/${sourcePath}`;
                    if (sourcePath.startsWith(pluginPrefix)) return sourcePath;
                }
                if (
                    sourcePath === `routes/${metadata.id_plugin}` ||
                    sourcePath === `i18n/${metadata.id_plugin}` ||
                    sourcePath === `plugins/routes/${metadata.id_plugin}` ||
                    sourcePath === `plugins/i18n/${metadata.id_plugin}`
                ) {
                    return sourcePath.startsWith("plugins/")
                        ? sourcePath
                        : `plugins/${sourcePath}`;
                }
                if (!sourcePath.startsWith("plugins/")) {
                    const firstSegment = sourcePath.split("/")[0];
                    if (["custom", "info", "routes", "i18n"].includes(firstSegment)) {
                        raise(
                            "INVALID_ARCHIVE",
                            `Distributed plugin path does not match "${metadata.id_plugin}": ${sourcePath}`,
                        );
                    }
                }
                if (sourcePath.startsWith("plugins/")) {
                    const parts = sourcePath.split("/");
                    if (
                        parts[1] === "i18n" &&
                        parts[2] === metadata.id_plugin &&
                        parts[3] === "locale"
                    ) {
                        return sourcePath;
                    }
                    return mapArchiveTarget(
                        sourcePath,
                        metadata.id_plugin,
                        availableFolders,
                    );
                }
                if (/^(?:custom|info|routes|i18n)$/.test(sourcePath)) {
                    raise(
                        "INVALID_ARCHIVE",
                        `Distributed plugin directory must include "${metadata.id_plugin}": ${sourcePath}`,
                    );
                }
                return `plugins/custom/${metadata.id_plugin}/${sourcePath}`;
            }

            for (const { entry, sourcePath } of archiveEntries) {
                if (isSymlinkEntry(entry)) {
                    raise("INVALID_PATH", `Symbolic links are not allowed: ${sourcePath}`);
                }

                if (sourcePath === "plugins" && !entry.dir) {
                    raise("INVALID_ARCHIVE", 'The "plugins" root must be a directory.');
                }
                const target = mapSourceTarget(sourcePath, entry);
                if (!target) continue;
                const normalizedTarget = normalizeArchivePath(target);
                const folded = normalizedTarget.toLowerCase();
                if (foldedTargets.has(folded)) {
                    raise("DUPLICATE_PATH", `Multiple ZIP entries map to ${normalizedTarget}.`);
                }
                foldedTargets.add(folded);
                sourceTargets[sourcePath] = normalizedTarget;

                if (entry.dir) {
                    directories.add(normalizedTarget);
                    continue;
                }

                const size = entry._data?.uncompressedSize;
                if (Number.isFinite(size)) {
                    if (size > LIMITS.MAX_FILE_BYTES) {
                        raise("ARCHIVE_TOO_LARGE", `Plugin file exceeds 25 MB: ${sourcePath}`);
                    }
                    expandedBytes += size;
                }
                if (expandedBytes > LIMITS.MAX_EXPANDED_BYTES) {
                    raise(
                        "ARCHIVE_TOO_LARGE",
                        "Plugin ZIP exceeds the 100 MB expanded size limit.",
                    );
                }
                if (
                    normalizedTarget.startsWith(`plugins/i18n/${metadata.id_plugin}/`) &&
                    !entry.dir &&
                    !/\.json$/i.test(sourcePath)
                ) {
                    raise(
                        "INVALID_I18N",
                        `Plugin locale files must be JSON: ${sourcePath}`,
                    );
                }
                files.push({ sourcePath, target: normalizedTarget, entry });
                targets.add(normalizedTarget);
            }

            for (const file of files) {
                let current = file.target.slice(0, file.target.lastIndexOf("/"));
                while (current && current !== "plugins") {
                    if (isOwnedTarget(current, metadata.id_plugin)) {
                        directories.add(current);
                    }
                    const separator = current.lastIndexOf("/");
                    current = separator === -1 ? "" : current.slice(0, separator);
                }
            }

            function targetForMetadataPath(value) {
                if (!value) return null;
                if (value.startsWith("plugins/")) {
                    return sourceTargets[value] || value;
                }
                const relative = value.replace(/^\.\//, "");
                const sourcePath = metadataPrefix
                    ? `${metadataPrefix}/${relative}`
                    : relative;
                return sourceTargets[sourcePath] || null;
            }

            const entryTarget = targetForMetadataPath(metadata.entry);
            const overrideEntryTarget = targetForMetadataPath(metadata.overrideEntry);
            const uiTarget = targetForMetadataPath(metadata.ui);
            if (metadata.entry && !entryTarget) {
                raise("INVALID_ENTRY", `Plugin entrypoint is not present: ${metadata.entry}`);
            }
            if (metadata.overrideEntry && !overrideEntryTarget) {
                raise(
                    "INVALID_ENTRY",
                    `Plugin override entrypoint is not present: ${metadata.overrideEntry}`,
                );
            }
            if (metadata.ui && !uiTarget) {
                raise("INVALID_ENTRY", `Plugin UI file is not present: ${metadata.ui}`);
            }

            const route = files.find(
                (file) =>
                    file.target === `plugins/routes/${metadata.id_plugin}/route.js`,
            );
            if (metadata.route && !route) {
                raise("INVALID_ENTRY", `Plugin route file is not present: ${metadata.route}`);
            }
            const locales = files
                .filter(
                    (file) =>
                        file.target.startsWith(`plugins/i18n/${metadata.id_plugin}/locale/`) &&
                        /\.json$/i.test(file.target) &&
                        !/language_template\.json$/i.test(file.target),
                )
                .map((file) => file.target);
            if (metadata.i18n && !locales.length) {
                raise("INVALID_ENTRY", `Plugin locale directory is empty or missing: ${metadata.i18n}`);
            }
            if (route && !metadata.permissions.includes("routes")) {
                raise(
                    "INVALID_METADATA",
                    'A plugin providing route.js must request the "routes" permission.',
                );
            }
            if (locales.length && !metadata.permissions.includes("i18n")) {
                raise(
                    "INVALID_METADATA",
                    'Plugins with locale files must request the "i18n" permission.',
                );
            }

            const moduleFolders = [
                ...new Set(
                    files
                        .map((file) => file.sourcePath)
                        .filter((name) => name.startsWith("plugins/"))
                        .map((name) => name.split("/")[1])
                        .filter(
                            (name) =>
                                name &&
                                availableFolders.has(name) &&
                                !reservedFolders.has(name),
                        ),
                ),
            ];
            const overrideModuleDirectory = overrideEntryTarget
                ? overrideEntryTarget.slice(
                      0,
                      overrideEntryTarget.lastIndexOf("/"),
                  ).slice("plugins/".length)
                : "";

            return {
                ...metadata,
                files,
                installedFiles: [...targets].sort(),
                installedDirectories: [...directories].sort(),
                sourceTargets,
                routeTarget: route ? route.target : null,
                entryTarget,
                uiTarget,
                overrideEntryTarget,
                overrideModuleDirectory,
                localeFiles: locales.sort(),
                moduleFolders: moduleFolders.sort(),
                expandedBytes,
            };
        }

        return Object.freeze({
            isPluginId,
            validatePathSegment,
            normalizeArchivePath,
            validateMetadata,
            validateDependencyMap,
            isSymlinkEntry,
            isOwnedTarget,
            mapArchiveTarget,
            planArchive,
            PluginCoreError,
            PERMISSIONS,
            RESERVED_PLUGIN_FOLDERS,
            LIMITS,
        });
    }

    return createPluginCore;
});
