/*!
 * NEO Campaign Portal widget loader.
 * Usage on any website:
 *   <div data-neo-portal-widget data-state="OH" data-limit="10"></div>
 *   <script src="https://<portal address>/embed.js" async></script>
 * Options (all optional): data-type (RC | R_ALL | ULP | ALL), data-status (open | closed | all),
 * data-state (two-letter code), data-q (search text), data-limit (3, 5, 10, 15, 25),
 * data-view (list | compact).
 * The widget is an iframe from the portal; this script only builds it and sets its height.
 */
(function () {
  "use strict";
  var me = document.currentScript || (function () {
    var s = document.querySelectorAll('script[src*="/embed.js"]');
    return s[s.length - 1];
  })();
  if (!me) return;
  var origin = new URL(me.src, location.href).origin;
  var KEYS = { type: "type", status: "status", state: "state", q: "q", limit: "limit", view: "view" };
  var count = 0;

  function build(el) {
    if (el.getAttribute("data-neo-ready")) return;
    el.setAttribute("data-neo-ready", "1");
    var id = "neo" + (++count) + Math.random().toString(36).slice(2, 8);
    var p = new URLSearchParams();
    for (var k in KEYS) {
      var v = el.getAttribute("data-" + k);
      if (v) p.set(KEYS[k], v);
    }
    p.set("wid", id);
    var f = document.createElement("iframe");
    f.src = origin + "/embed/cases?" + p.toString();
    f.title = el.getAttribute("data-title") || "NEO Campaign Portal: NLRB cases";
    f.loading = "lazy";
    f.referrerPolicy = "strict-origin-when-cross-origin";
    f.style.cssText = "width:100%;max-width:100%;height:600px;border:0;border-radius:8px;display:block";
    f.setAttribute("data-neo-id", id);
    el.appendChild(f);
  }

  window.addEventListener("message", function (e) {
    if (e.origin !== origin || !e.data || e.data.source !== "neo-portal-widget") return;
    var h = Number(e.data.height);
    if (!(h > 0 && h < 5000)) return;
    var f = document.querySelector('iframe[data-neo-id="' + String(e.data.id).replace(/[^A-Za-z0-9_-]/g, "") + '"]');
    if (f) f.style.height = Math.ceil(h) + 2 + "px";
  });

  function init() {
    var els = document.querySelectorAll("[data-neo-portal-widget]");
    for (var i = 0; i < els.length; i++) build(els[i]);
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
