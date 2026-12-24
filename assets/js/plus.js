/* Linga · payer Linga+ par Mobile Money. Parle à l'API (CONTRAT.md, « Payer Linga+ ») ; les prix viennent d'elle. */
(function () {
  "use strict";

  var API = "https://api.linga.chat";
  var KEPT = "linga-plus";
  var POLL = 3000;
  var PATIENCE = 6 * 60 * 1000; // la demande de l'opérateur expire en cinq minutes environ
  var OFFLINE = "Linga ne répond pas. Vérifie ta connexion, puis réessaie.";

  var root = document.getElementById("payer");
  var formulas = [];
  var state = load(); // { email, plan, token, payment: { id, amount } }, gardé si la page est rechargée
  var attempt = null; // un même essai renvoyé garde son identifiant : il ne paie qu'une fois
  var polling = 0;

  function load() {
    try {
      return JSON.parse(window.sessionStorage.getItem(KEPT)) || {};
    } catch (error) {
      return {};
    }
  }

  function keep(changes) {
    Object.assign(state, changes);
    try {
      window.sessionStorage.setItem(KEPT, JSON.stringify(state));
    } catch (error) { /* navigation privée : la page marche, sans survivre à un rechargement */ }
  }

  function step(name) { return root.querySelector('[data-step="' + name + '"]'); }

  function show(name, focus) {
    root.querySelectorAll("[data-step]").forEach(function (one) { one.hidden = one.dataset.step !== name; });
    complain(step(name), "");
    var title = step(name).querySelector("h2");
    if (focus !== false && title) title.focus();
  }

  function complain(where, message) {
    var error = where.querySelector(".pay__error");
    if (!error) return;
    error.textContent = message;
    error.hidden = !message;
  }

  function fill(name, value) {
    root.querySelectorAll("[data-" + name + "]").forEach(function (one) { one.textContent = value; });
  }

  function francs(amount) { return amount.toLocaleString("fr-FR") + "\u00a0FCFA"; }
  function months(n) { return n + "\u00a0mois"; }

  function call(method, path, body) {
    var headers = {};
    if (body) headers["Content-Type"] = "application/json";
    if (state.token) headers["X-Linga-Session"] = state.token;
    return fetch(API + path, { method: method, headers: headers, body: body && JSON.stringify(body) })
      .catch(function () { throw { code: "offline", message: OFFLINE }; })
      .then(function (response) {
        return response.text().then(function (text) {
          var data = null;
          try { data = text ? JSON.parse(text) : null; } catch (error) { /* page d'erreur du serveur */ }
          if (response.ok) return data;
          throw { code: (data && data.code) || "server", message: (data && data.detail) || OFFLINE };
        });
      });
  }

  /* Pendant l'envoi, le bouton ne repart pas. */
  function onSubmit(name, action) {
    var form = step(name);
    var busy = false;
    form.addEventListener("submit", function (event) {
      event.preventDefault();
      if (busy) return;
      complain(form, "");
      var button = form.querySelector('[type="submit"]');
      busy = button.disabled = true;
      Promise.resolve().then(function () { return action(form); }).catch(function (error) {
        if (!error.code) throw error;
        if (error.code === "session_expired") return restart(error.message);
        complain(form, error.message);
      }).finally(function () { busy = button.disabled = false; });
    });
  }

  function refuse(message) { throw { code: "form", message: message }; }

  function restart(message) {
    keep({ token: null });
    show("offer");
    complain(step("offer"), message || "");
  }

  function chosen() { return formulas.find(function (one) { return one.id === state.plan; }); }

  function drawFormulas() {
    if (!chosen()) keep({ plan: formulas[0].id });
    step("offer").querySelector("[data-formulas]").replaceChildren.apply(
      step("offer").querySelector("[data-formulas]"),
      formulas.map(function (one) {
        var label = document.createElement("label");
        label.className = "pay__formula";
        var radio = document.createElement("input");
        radio.type = "radio";
        radio.name = "plan";
        radio.value = one.id;
        radio.checked = one.id === state.plan;
        var name = document.createElement("strong");
        name.textContent = months(one.months);
        var price = document.createElement("span");
        price.textContent = francs(one.price);
        if (one.months > 1) {
          var each = document.createElement("small");
          each.textContent = "soit " + francs(Math.round(one.price / one.months)) + " par mois";
          price.append(each);
        }
        label.append(radio, name, price);
        return label;
      }));
  }

  function loadOffer() {
    return call("GET", "/plus/offer").then(function (offer) { formulas = offer.formulas; });
  }

  function start(focus) {
    show("loading", false);
    loadOffer().then(function () {
      step("offer").elements.email.value = state.email || "";
      if (formulas.length) drawFormulas();
      if (state.token && state.payment) return follow();
      if (!formulas.length) return show("closed", focus);
      if (state.token) return openPay();
      show("offer", focus);
    }).catch(function (error) {
      if (!error.code) throw error;
      show("offline", focus);
    });
  }

  function until(where, before) {
    var line = step(where).querySelector("[data-until]");
    line.hidden = true;
    return call("GET", "/plus/account").then(function (account) {
      if (!account.expiresAt) return;
      line.lastElementChild.textContent = before + new Date(account.expiresAt)
        .toLocaleDateString("fr-FR", { day: "numeric", month: "long", year: "numeric" });
      line.hidden = false;
    });
  }

  function openPay() {
    fill("email", state.email);
    fill("formula", months(chosen().months) + ", " + francs(chosen().price));
    fill("pay", "Payer " + francs(chosen().price));
    show("pay");
    until("pay", "jusqu'au ").catch(function (error) {
      if (error.code === "session_expired") restart(error.message);
    });
  }

  /* 06 612 34 56, avec ou sans +242 : neuf chiffres. */
  function national(typed) {
    var digits = typed.replace(/[^\d+]/g, "").replace(/^(\+|00)?242(?=0\d{8}$)/, "");
    return /^0[456]\d{7}$/.test(digits) ? digits : null;
  }

  function follow() {
    var mine = ++polling;
    var since = Date.now();
    fill("amount", francs(state.payment.amount));
    fill("waiting", "En attente de ta validation…");
    show("waiting");
    (function ask() {
      if (mine !== polling) return;
      call("GET", "/plus/payments/" + state.payment.id).then(function (payment) {
        if (payment.status === "processing") return false;
        keep({ payment: null });
        attempt = null;
        if (payment.status === "paid") {
          show("paid");
          until("paid", "jusqu'au ").catch(function () { /* le merci suffit */ });
        } else if (chosen()) {
          openPay();
          complain(step("pay"), payment.message);
        } else {
          show("closed");
        }
        return true;
      }).catch(function (error) {
        if (!error.code) throw error;
        if (error.code === "payment_not_found") keep({ payment: null });
        if (error.code === "payment_not_found" || error.code === "session_expired") {
          restart(error.message);
          return true;
        }
        fill("waiting", "La connexion est coupée. On continue d'essayer…");
        return false;
      }).then(function (over) {
        if (over || mine !== polling) return;
        if (Date.now() - since > PATIENCE) return show("late");
        window.setTimeout(ask, POLL);
      });
    })();
  }

  function newId() {
    if (window.crypto.randomUUID) return window.crypto.randomUUID();
    var bytes = window.crypto.getRandomValues(new Uint8Array(16));
    bytes[6] = (bytes[6] & 15) | 64;
    bytes[8] = (bytes[8] & 63) | 128;
    var hex = Array.from(bytes, function (b) { return b.toString(16).padStart(2, "0"); }).join("");
    return hex.replace(/^(.{8})(.{4})(.{4})(.{4})/, "$1-$2-$3-$4-");
  }

  onSubmit("offer", function (form) {
    var email = form.elements.email.value.trim();
    if (!/^\S+@\S+\.\S+$/.test(email)) refuse("Écris l'adresse e-mail de ton compte Linga.");
    var picked = form.querySelector('[name="plan"]:checked').value;
    var known = state.token && state.email === email;
    keep({ email: email, plan: picked });
    if (known) return openPay();
    keep({ token: null });
    return call("POST", "/auth/plus/code", { email: email }).then(function () {
      fill("email", email);
      step("code").elements.code.value = "";
      show("code");
    });
  });

  onSubmit("code", function (form) {
    var code = form.elements.code.value.replace(/\D/g, "");
    if (code.length !== 6) refuse("Le code a 6 chiffres.");
    return call("POST", "/auth/plus/session", { email: state.email, code: code }).then(function (session) {
      keep({ token: session.token });
      openPay();
    });
  });

  onSubmit("pay", function (form) {
    var phone = national(form.elements.phone.value);
    if (!phone) refuse("Écris un numéro MTN ou Airtel du Congo-Brazzaville, par exemple 06\u00a0612\u00a034\u00a056.");
    var formula = chosen();
    var asked = [formula.id, formula.price, phone].join();
    if (!attempt || attempt.asked !== asked) attempt = { id: newId(), asked: asked };
    return call("POST", "/plus/payments", { id: attempt.id, plan: formula.id, price: formula.price, phone: phone })
      .then(function (payment) {
        keep({ payment: { id: payment.id, amount: payment.amount } });
        follow();
      }, function (error) {
        if (error.code === "offline" || error.code === "server") throw error; // peut-être parti : même identifiant au prochain essai
        attempt = null;
        if (error.code === "purchases_unavailable") return show("closed");
        if (error.code !== "price_changed" && error.code !== "invalid_plan") throw error;
        return loadOffer().then(function () {
          if (!formulas.length) return show("closed");
          drawFormulas();
          show("offer");
          complain(step("offer"), "Les prix viennent de changer. Rien n'a été débité : regarde les nouveaux, puis continue.");
        });
      });
  });

  step("pay").elements.phone.addEventListener("input", function (event) {
    var phone = national(event.target.value);
    step("pay").querySelector("[data-operator]").textContent = !phone
      ? "Un numéro du Congo-Brazzaville, qui commence par 04, 05 ou 06."
      : phone[1] === "6" ? "Tu paieras avec MTN Mobile Money." : "Tu paieras avec Airtel Money.";
  });
  root.querySelectorAll("[data-back]").forEach(function (button) {
    button.addEventListener("click", function () { show("offer"); });
  });
  root.querySelector("[data-retry]").addEventListener("click", function () { start(); });
  root.querySelector("[data-again]").addEventListener("click", follow);

  start(false);
})();
