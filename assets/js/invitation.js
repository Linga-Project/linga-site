/* Linga · page d'invitation : le code est après le « # » de l'adresse, il n'est envoyé à aucun serveur. */
(function () {
  "use strict";

  function show() {
    var box = document.getElementById("code-ami");
    // Mêmes lettres que le serveur : ni 0, O, 1, I, L. Autre chose n'est pas un code de Linga.
    var code = window.location.hash.slice(1).toUpperCase();
    var valid = /^[2-9A-HJKMNP-Z]{8}$/.test(code);
    box.hidden = !valid;
    if (!valid) return;
    box.querySelector("[data-code]").textContent = code;
    box.querySelector("[data-copied]").textContent = "";
    box.querySelector("[data-copy]").onclick = function () {
      var said = box.querySelector("[data-copied]");
      var failed = function () { said.textContent = "La copie n'a pas marché : garde le doigt sur le code pour le copier."; };
      if (!navigator.clipboard) return failed();
      navigator.clipboard.writeText(code).then(function () { said.textContent = "Code copié."; }, failed);
    };
  }

  window.addEventListener("hashchange", show);
  show();
})();
