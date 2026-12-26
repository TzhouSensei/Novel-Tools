const { contextBridge, ipcRenderer } = require("electron");
const fs = require("fs");
const path = require("path");

const pendingOpenFiles = [];
let openFileCallback = null;

ipcRenderer.on("app:open-file", (_event, payload) => {
    if (typeof openFileCallback === "function") {
        openFileCallback(payload);
    } else {
        pendingOpenFiles.push(payload);
    }
});

contextBridge.exposeInMainWorld("api", {
    readFile: (filePath) => {
        return fs.readFileSync(filePath, "utf-8");
    },

    writeFile: (filePath, data) => {
        fs.writeFileSync(filePath, data, "utf-8");
    },

    readJSON: (filePath) => {
        return JSON.parse(fs.readFileSync(filePath, "utf-8"));
    },

    writeJSON: (filePath, obj) => {
        fs.writeFileSync(filePath, JSON.stringify(obj, null, 2));
    },

    joinPath: (...args) => path.join(...args),

    plugins: Object.freeze({
        list: () => ipcRenderer.invoke("plugins:list"),
        install: () => ipcRenderer.invoke("plugins:install"),
        update: (id) => ipcRenderer.invoke("plugins:update", id),
        readEntry: (id) => ipcRenderer.invoke("plugins:read-entry", id),
        planEnable: (id) => ipcRenderer.invoke("plugins:plan-enable", id),
        enabledPlan: () => ipcRenderer.invoke("plugins:enabled-plan"),
        setState: (id, state, error) =>
            ipcRenderer.invoke("plugins:set-state", id, state, error),
        planDisable: (id) => ipcRenderer.invoke("plugins:plan-disable", id),
        uninstall: (id) => ipcRenderer.invoke("plugins:uninstall", id),
        revokePermissions: (id) =>
            ipcRenderer.invoke("plugins:revoke-permissions", id),
        readData: (id, key) =>
            ipcRenderer.invoke("plugins:read-data", id, key),
        writeData: (id, key, value) =>
            ipcRenderer.invoke("plugins:write-data", id, key, value),
    }),

    books: Object.freeze({
        pick: (extension) => ipcRenderer.invoke("books:pick", extension),
        read: (filePath) => ipcRenderer.invoke("books:read", filePath),
        write: (filePath, bytes) =>
            ipcRenderer.invoke("books:write", filePath, bytes),
    }),

    files: Object.freeze({
        consumeOpenFiles: () => ipcRenderer.invoke("app:consume-open-files"),
        readOpenFile: (filePath) => ipcRenderer.invoke("app:read-open-file", filePath),
        onOpenFile: (callback) => {
            if (typeof callback !== "function") return () => {};
            openFileCallback = callback;
            while (pendingOpenFiles.length) {
                openFileCallback(pendingOpenFiles.shift());
            }
            return () => {
                if (openFileCallback === callback) openFileCallback = null;
            };
        },
    }),
});
