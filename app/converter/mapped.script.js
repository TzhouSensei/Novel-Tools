(function () {
    var SCRIPT_MAP = {
        v1: "model/desktop/converter.js",
        v2: "model/desktop/converter-v2.js",
        v3: "model/mobile/converter-mobile.js",
        v4: "model/mobile/converter-v2-mobile.js",
    };
    var saved = null;
    try {
        saved = localStorage.getItem("converterVersion");
    } catch (e) {}
    if (!saved || !SCRIPT_MAP[saved]) {
        var coarse =
            window.matchMedia && window.matchMedia("(pointer: coarse)").matches;
        var small = Math.min(screen.width, screen.height) < 480;
        saved = coarse || small ? "v3" : "v1";
        try {
            localStorage.setItem("converterVersion", saved);
        } catch (e) {}
    }
    window.__converterVersion = saved;
    window.__converterScriptMap = SCRIPT_MAP;

    var link = document.createElement("link");
    link.rel = "modulepreload";
    link.href = SCRIPT_MAP[saved];
    document.head.appendChild(link);
})();
