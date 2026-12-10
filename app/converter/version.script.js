(function () {
    var SCRIPT_MAP = window.__converterScriptMap;
    var version = window.__converterVersion || "v1";

    function loadScript(v) {
        var old = document.getElementById("converter-script");
        if (old) old.remove();

        var script = document.createElement("script");
        script.id = "converter-script";
        script.type = "module";
        script.src = SCRIPT_MAP[v];
        document.body.appendChild(script);
    }

    var radios = document.querySelectorAll('input[name="ver"]');
    for (var i = 0; i < radios.length; i++) {
        radios[i].checked = radios[i].value === version;
        radios[i].addEventListener("change", function () {
            if (!this.checked) return;
            try {
                localStorage.setItem("converterVersion", this.value);
            } catch (e) {}
            location.reload();
        });
    }

    var fileInput = document.getElementById("file");
    var fileNameEl = document.getElementById("file-name");
    if (fileInput && fileNameEl) {
        fileInput.addEventListener("change", function () {
            fileNameEl.textContent = fileInput.files[0]
                ? fileInput.files[0].name
                : "";
        });
    }

    window.switchVersion = function (v) {
        if (SCRIPT_MAP[v]) {
            try {
                localStorage.setItem("converterVersion", v);
            } catch (e) {}
            location.reload();
        }
    };

    loadScript(version);
})();
