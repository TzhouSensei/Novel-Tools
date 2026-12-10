const { app, BrowserWindow, Menu, dialog, ipcMain } = require("electron");
const path = require("path");
const fs = require("node:fs/promises");
const { registerSpaFileProtocol } = require("./electron-protocol");
const { registerPluginIpc } = require("./libs/plugins/plugin-store");

let win;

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

app.whenReady().then(() => {
    const pluginRoot = path.join(app.getPath("userData"), "plugins");
    registerSpaFileProtocol(__dirname, pluginRoot);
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

app.on("window-all-closed", () => {
    if (process.platform !== "darwin") {
        app.quit();
    }
});
