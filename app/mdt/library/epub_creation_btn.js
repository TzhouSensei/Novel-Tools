(function () {
    var overlay = document.getElementById("epub-tools-overlay");
    var openBtn = document.getElementById("epub-tools-btn");
    if (!overlay || !openBtn) return;

    function openOverlay() {
        overlay.classList.add("show");
    }

    function closeOverlay() {
        overlay.classList.remove("show");
    }

    openBtn.addEventListener("click", openOverlay);

    var closeBtn = document.getElementById("epub-tools-close");
    if (closeBtn) closeBtn.addEventListener("click", closeOverlay);

    overlay.addEventListener("click", function (e) {
        if (e.target === overlay) closeOverlay();
    });

    document.addEventListener("keydown", function (e) {
        if (e.key === "Escape") closeOverlay();
    });

    var cards = overlay.querySelectorAll("[data-goto]");
    for (var i = 0; i < cards.length; i++) {
        cards[i].addEventListener("click", function () {
            window.location.href = this.getAttribute("data-goto");
        });
    }
})();
