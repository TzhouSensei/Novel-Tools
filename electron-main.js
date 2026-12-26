const { app, BrowserWindow, Menu, dialog, ipcMain } = require("electron");
const path = require("path");
const fs = require("node:fs/promises");
const { registerSpaFileProtocol } = require("./electron-protocol");
const { registerPluginIpc } = require("./libs/plugins/plugin-store");

let win;
let isFlushingOpenFiles = false;
let isRendererInitialized = false;
const pendingOpenPaths = [];

function isSupportedFilePath(value) {
    if (
        typeof value !== "string" ||
        !value.trim() ||
        value.startsWith("-")
    ) {
        return false;
    }
    return [".creator", ".epub"].includes(path.extname(value).toLowerCase());
}

function enqueueOpenFiles(filePaths) {
    for (const filePath of filePaths || []) {
        if (!isSupportedFilePath(filePath)) continue;
        const resolvedPath = path.resolve(filePath);
        if (!pendingOpenPaths.includes(resolvedPath)) {
            pendingOpenPaths.push(resolvedPath);
        }
    }
    flushPendingOpenFiles();
}

async function flushPendingOpenFiles() {
    if (
        !isRendererInitialized ||
        !win ||
        win.isDestroyed() ||
        win.webContents.isDestroyed() ||
        win.webContents.isLoading() ||
        isFlushingOpenFiles
    ) {
        return;
    }

    isFlushingOpenFiles = true;
    try {
        while (pendingOpenPaths.length) {
            const filePath = pendingOpenPaths.shift();
            try {
                const stat = await fs.stat(filePath);
                if (!stat.isFile()) continue;
                if (
                    !win ||
                    win.isDestroyed() ||
                    win.webContents.isDestroyed()
                ) {
                    pendingOpenPaths.unshift(filePath);
                    break;
                }
                win.webContents.send("app:open-file", {
                    path: filePath,
                    name: path.basename(filePath),
                    extension: path.extname(filePath).toLowerCase(),
                });
            } catch (error) {
                console.error("[Electron] Could not open external file:", filePath, error);
            }
        }
    } finally {
        isFlushingOpenFiles = false;
    }
}

function createWindow() {
    win = new BrowserWindow({
        width: 1300,
        height: 800,
        webPreferences: {
            preload: path.join(__dirname, "preload.js"),
            contextIsolation: true,
            nodeIntegration: false,
            sandbox: false
        },
    });

    win.loadFile(path.join(__dirname, "index.html"));
    win.webContents.on("did-finish-load", flushPendingOpenFiles);
    win.on("closed", () => {
        win = null;
    });

    win.webContents.on("before-input-event", (event, input) => {
        const ctrl = input.control || input.meta;
        const shift = input.shift;
        const key = (input.key || "").toLowerCase();

        const isReload = ctrl && key === "r" && !shift;
        const isForceReload = ctrl && shift && key === "r";
        const isMinimize = ctrl && key === "m";
        const isClose = ctrl && key === "w";

        const isBack = input.alt && key === "arrowleft";
        const isForward = input.alt && key === "arrowright";

        if (isReload) {
            win.reload();
            return;
        }

        if (isForceReload) {
            win.webContents.reloadIgnoringCache();
            return;
        }

        if (isMinimize) {
            win.minimize();
            return;
        }

        if (isClose) {
            win.close();
            return;
        }

        if (isBack) {
            win.webContents.goBack();
            return;
        }

        if (isForward) {
            win.webContents.goForward();
            return;
        }

        event.preventDefault();
    });

    win.webContents.on("devtools-opened", () => {
        win.webContents.closeDevTools();
    });

    Menu.setApplicationMenu(null);
    win.setMenuBarVisibility(false);
}

const hasSingleInstanceLock = app.requestSingleInstanceLock();

if (!hasSingleInstanceLock) {
    app.quit();
} else {
    const startupFilePaths = process.argv
        .slice(1)
        .filter((arg) => isSupportedFilePath(arg));
    enqueueOpenFiles(startupFilePaths);

    app.on("second-instance", (_event, commandLine) => {
        enqueueOpenFiles(commandLine);
        if (win && !win.isDestroyed()) {
            if (win.isMinimized()) win.restore();
            win.focus();
        }
    });

    app.on("open-file", (event, filePath) => {
        event.preventDefault();
        enqueueOpenFiles([filePath]);
    });

    app.whenReady().then(() => {
        const pluginRoot = path.join(app.getPath("userData"), "addons");
        registerSpaFileProtocol(__dirname, pluginRoot);
        ipcMain.handle("app:consume-open-files", async () => {
            isRendererInitialized = true;
            const queuedPaths = pendingOpenPaths.splice(0);
            const files = [];

            for (const filePath of queuedPaths) {
                try {
                    if (!isSupportedFilePath(filePath)) continue;
                    const resolvedPath = path.resolve(filePath);
                    const stat = await fs.stat(resolvedPath);
                    if (!stat.isFile()) continue;
                    files.push({
                        path: resolvedPath,
                        name: path.basename(resolvedPath),
                        extension: path.extname(resolvedPath).toLowerCase(),
                    });
                } catch (error) {
                    console.error(
                        "[Electron] Could not consume external file:",
                        filePath,
                        error,
                    );
                }
            }

            return files;
        });
        ipcMain.handle("app:read-open-file", async (_event, filePath) => {
            if (!isSupportedFilePath(filePath)) {
                throw new Error("Unsupported external file type.");
            }
            const resolvedPath = path.resolve(filePath);
            const stat = await fs.stat(resolvedPath);
            if (!stat.isFile()) throw new Error("The selected path is not a file.");
            return {
                path: resolvedPath,
                name: path.basename(resolvedPath),
                extension: path.extname(resolvedPath).toLowerCase(),
                bytes: new Uint8Array(await fs.readFile(resolvedPath)),
            };
        });
        ipcMain.handle("books:pick", async (_event, extension) => {
            const allowedExtensions = {
                epub: { name: "EPUB books", extensions: ["epub"] },
                txt: { name: "Text files", extensions: ["txt"] },
            };
            const filter = allowedExtensions[extension];
            if (!filter) throw new Error("Unsupported book file type.");
            const selection = await dialog.showOpenDialog(win, {
                properties: ["openFile"],
                filters: [filter],
            });
            if (selection.canceled || !selection.filePaths[0]) return null;
            return {
                path: selection.filePaths[0],
                name: path.basename(selection.filePaths[0]),
            };
        });
        ipcMain.handle("books:read", async (_event, filePath) => {
            if (
                typeof filePath !== "string" ||
                ![".epub", ".txt"].includes(path.extname(filePath).toLowerCase())
            ) {
                throw new Error("Unsupported book file type.");
            }
            const stat = await fs.stat(filePath);
            if (!stat.isFile()) throw new Error("The selected book is not a file.");
            return {
                name: path.basename(filePath),
                bytes: new Uint8Array(await fs.readFile(filePath)),
            };
        });
        ipcMain.handle("books:write", async (_event, filePath, bytes) => {
            if (
                typeof filePath !== "string" ||
                ![".epub", ".txt"].includes(path.extname(filePath).toLowerCase())
            ) {
                throw new Error("Unsupported book file type.");
            }
            if (!(bytes instanceof Uint8Array)) {
                throw new TypeError("Book contents must be provided as bytes.");
            }
            const stat = await fs.stat(filePath);
            if (!stat.isFile()) throw new Error("The selected book is not a file.");
            await fs.writeFile(filePath, bytes);
            return { success: true };
        });
        registerPluginIpc({
            ipcMain,
            dialog,
            appRoot: __dirname,
            userDataRoot: app.getPath("userData"),
            getWindow: () => win,
        });

        createWindow();

        app.on("activate", () => {
            if (BrowserWindow.getAllWindows().length === 0) {
                createWindow();
            }
        });
    });
}

app.on("window-all-closed", () => {
    if (process.platform !== "darwin") {
        app.quit();
    }
});
