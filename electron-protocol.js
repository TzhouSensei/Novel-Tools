const { protocol } = require("electron");
const path = require("path");
const fs = require("fs");

function hasNoSymlinkComponents(root, relativePath) {
    let rootStat;
    try {
        rootStat = fs.lstatSync(root);
    } catch {
        return false;
    }
    if (!rootStat.isDirectory() || rootStat.isSymbolicLink()) return false;
    let current = root;
    const parts = relativePath.split(path.sep).filter(Boolean);
    for (const [index, segment] of parts.entries()) {
        current = path.join(current, segment);
        try {
            const stat = fs.lstatSync(current);
            if (stat.isSymbolicLink()) return false;
            if (index < parts.length - 1) {
                if (!stat.isDirectory()) return false;
            }
        } catch {
            return false;
        }
    }
    return true;
}

function resolveFileTarget(
    requestUrl,
    shell,
    appRoot = path.dirname(shell),
    pluginRoot = path.join(appRoot, "plugins"),
) {
    let pathname;
    try {
        pathname = decodeURIComponent(new URL(requestUrl).pathname);
    } catch (e) {
        pathname = requestUrl;
    }
    if (/^\/[A-Za-z]:/.test(pathname)) pathname = pathname.slice(1);

    let target = path.normalize(pathname);
    const appPluginRoot = path.resolve(appRoot, "plugins");
    const packagedPluginRoot =
        process.resourcesPath && appRoot.includes("app.asar")
            ? path.resolve(process.resourcesPath, "plugins")
            : null;

    const pluginRelative = path.relative(appPluginRoot, target);
    const isPluginRequest =
        pluginRelative !== ".." &&
        !pluginRelative.startsWith(`..${path.sep}`) &&
        !path.isAbsolute(pluginRelative);

    if (isPluginRequest) {
        const installedTarget = path.resolve(pluginRoot, pluginRelative);
        if (
            fs.existsSync(installedTarget) &&
            hasNoSymlinkComponents(pluginRoot, pluginRelative)
        ) {
            return installedTarget;
        }
        if (fs.existsSync(installedTarget)) return shell;

        if (
            packagedPluginRoot &&
            fs.existsSync(packagedPluginRoot)
        ) {
            const packagedTarget = path.resolve(packagedPluginRoot, pluginRelative);
            if (
                fs.existsSync(packagedTarget) &&
                hasNoSymlinkComponents(packagedPluginRoot, pluginRelative)
            ) {
                return packagedTarget;
            }
        }

        if (/\.html?$/i.test(pluginRelative)) return shell;
        if (!fs.existsSync(target)) return installedTarget;
    }

    try {
        if (fs.statSync(target).isDirectory()) {
            if (isPluginRequest) return shell;
            target = path.join(target, "index.html");
        }
    } catch (e) {
        if (!isPluginRequest) target = shell;
    }
    return target;
}


function registerSpaFileProtocol(appRoot, pluginRoot) {
    const shell = path.join(appRoot, "index.html");
    const resolveTarget = (requestUrl) =>
        resolveFileTarget(requestUrl, shell, appRoot, pluginRoot);
    try {
        protocol.interceptFileProtocol("file", (request, callback) => {
            callback(resolveTarget(request.url));
        });
    } catch (e) {
        protocol.handle("file", async (request) => {
            const target = resolveTarget(request.url);
            try {
                const stat = await fs.promises.stat(target);
                if (!stat.isFile()) throw new Error("Not a file");
                const type =
                    ({
                        ".css": "text/css",
                        ".html": "text/html",
                        ".ico": "image/x-icon",
                        ".jpeg": "image/jpeg",
                        ".jpg": "image/jpeg",
                        ".js": "text/javascript",
                        ".json": "application/json",
                        ".mjs": "text/javascript",
                        ".png": "image/png",
                        ".svg": "image/svg+xml",
                        ".webp": "image/webp",
                        ".woff": "font/woff",
                        ".woff2": "font/woff2",
                    })[path.extname(target).toLowerCase()] ||
                    "application/octet-stream";
                return new Response(await fs.promises.readFile(target), {
                    headers: { "Content-Type": `${type}; charset=utf-8` },
                });
            } catch (error) {
                return new Response(error.message, {
                    status: 404,
                    headers: { "Content-Type": "text/plain; charset=utf-8" },
                });
            }
        });
    }
}

module.exports = { registerSpaFileProtocol, resolveFileTarget };
