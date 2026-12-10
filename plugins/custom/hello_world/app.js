"use strict";

/**
 * Minimal sandbox-worker-v1 entry point.
 */
self.activate = async function (api) {
    await api.on("home-render", function () {
        api.toast("Hello World plugin is active");
    });
};
