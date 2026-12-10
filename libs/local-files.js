(function () {
    "use strict";

    function getDesktopBookApi() {
        if (window.api?.books) return window.api.books;
        try {
            return window.parent !== window ? window.parent.api?.books : null;
        } catch (error) {
            return null;
        }
    }

    async function readDesktopFile(bookApi, filePath) {
        const result = await bookApi.read(filePath);
        return new File([result.bytes], result.name);
    }

    function blobToBase64(blob) {
        return new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => {
                const result = String(reader.result || "");
                resolve(result.slice(result.indexOf(",") + 1));
            };
            reader.onerror = () => reject(reader.error);
            reader.readAsDataURL(blob);
        });
    }

    async function pick(options) {
        const extension = options.extension.toLowerCase();
        const mimeType = options.mimeType || "application/octet-stream";

        const bookApi = getDesktopBookApi();
        if (bookApi?.pick) {
            const selected = await bookApi.pick(extension);
            if (!selected) return null;
            return {
                file: await readDesktopFile(bookApi, selected.path),
                path: selected.path,
            };
        }

        if (window.nativeBridge?.canPick()) {
            const selected = await window.nativeBridge.pickFileReference({
                types: [mimeType],
            });
            if (selected && !selected.path) {
                throw new Error("The native file picker did not provide a reusable file path.");
            }
            return selected
                ? { file: selected.file, path: selected.path }
                : null;
        }

        if (typeof window.showOpenFilePicker === "function") {
            const [handle] = await window.showOpenFilePicker({
                types: [
                    {
                        description: options.description || extension.toUpperCase(),
                        accept: { [mimeType]: [`.${extension}`] },
                    },
                ],
                multiple: false,
            });
            return { file: await handle.getFile(), fileHandle: handle };
        }

        throw new Error("Direct file linking is not supported in this browser.");
    }

    function requestReadPermission(reference) {
        if (!reference.fileHandle) return Promise.resolve();

        const requestPermission = reference.fileHandle.requestPermission;
        if (typeof requestPermission !== "function") {
            return Promise.reject(
                new Error("The linked file does not support permission requests."),
            );
        }

        return requestPermission
            .call(reference.fileHandle, { mode: "read" })
            .then((permission) => {
                if (permission !== "granted") {
                    throw new Error("Permission to read the linked file was denied.");
                }
            });
    }

    async function read(reference) {
        if (reference.fileHandle) {
            const permission = await reference.fileHandle.queryPermission({
                mode: "read",
            });
            if (
                permission !== "granted" &&
                (await reference.fileHandle.requestPermission({ mode: "read" })) !==
                    "granted"
            ) {
                throw new Error("Permission to read the linked file was denied.");
            }
            return await reference.fileHandle.getFile();
        }

        if (reference.sourcePath) {
            const bookApi = getDesktopBookApi();
            if (bookApi?.read) {
                return await readDesktopFile(bookApi, reference.sourcePath);
            }
            if (window.nativeBridge?.readPickedFile) {
                return await window.nativeBridge.readPickedFile(
                    reference.sourcePath,
                    reference.sourceFileName,
                    reference.mimeType,
                );
            }
        }

        throw new Error("The linked file reference is unavailable.");
    }

    async function write(reference, blob) {
        if (reference.fileHandle) {
            const permission = await reference.fileHandle.queryPermission({
                mode: "readwrite",
            });
            if (
                permission !== "granted" &&
                (await reference.fileHandle.requestPermission({
                    mode: "readwrite",
                })) !== "granted"
            ) {
                throw new Error("Permission to edit the linked file was denied.");
            }
            const writable = await reference.fileHandle.createWritable();
            await writable.write(blob);
            await writable.close();
            return;
        }

        if (reference.sourcePath) {
            const bookApi = getDesktopBookApi();
            if (bookApi?.write) {
                await bookApi.write(
                    reference.sourcePath,
                    new Uint8Array(await blob.arrayBuffer()),
                );
                return;
            }
            if (window.nativeBridge?.writeFile) {
                const result = await window.nativeBridge.writeFile(
                    reference.sourcePath,
                    await blobToBase64(blob),
                    { encoding: "base64" },
                );
                if (result === false || result?.success === false) {
                    throw new Error(
                        result.error || "The linked file could not be written.",
                    );
                }
                return;
            }
        }

        throw new Error("The linked file cannot be edited in this environment.");
    }

    window.localFileAccess = { pick, read, write, requestReadPermission };
})();
