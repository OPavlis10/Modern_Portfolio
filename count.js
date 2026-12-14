/* Visit counter. No cookies, no storage of who you are: one small request to
   GoatCounter per page view (path, title, referrer, screen size).
   Stop counting your own browser: open any page with #nocount (again with #count to undo). */
(function () {
  var CODE = "pavlis"; // GoatCounter site code: https://pavlis.goatcounter.com
  var END = "https://" + CODE + ".goatcounter.com/count";
  var h = location.hostname;
  var local = !h || h === "localhost" || h === "127.0.0.1" || h === "[::1]" || /\.(localhost|test)$/.test(h);

  try {
    if (location.hash === "#nocount") localStorage.setItem("op-nocount", "1");
    if (location.hash === "#count") localStorage.removeItem("op-nocount");
  } catch (e) {}
  var off = false;
  try { off = localStorage.getItem("op-nocount") === "1"; } catch (e) {}

  function send(q) {
    if (local || off) return;
    var w = window, n = navigator;
    if (n.webdriver || w._phantom || w.__nightmare || w.callPhantom) q.b = n.webdriver ? 153 : 150;
    q.rnd = Math.random().toString(36).slice(2, 8);
    var s = [];
    for (var k in q) if (q[k] !== "" && q[k] != null) s.push(k + "=" + encodeURIComponent(q[k]));
    var img = new Image();
    img.referrerPolicy = "no-referrer-when-downgrade";
    img.src = END + "?" + s.join("&");
  }

  var me = document.currentScript;
  var ref = document.referrer;
  try { if (ref && new URL(ref).hostname === h) ref = ""; } catch (e) {}
  send({
    p: (me && me.dataset.path) || location.pathname,
    t: document.title,
    r: ref,
    s: [screen.width, screen.height, window.devicePixelRatio || 1].join(","),
  });

  /* events: opCount("cv-pdf") — the name must not start with "/" */
  window.opCount = function (name) { send({ p: String(name).replace(/^\/+/, ""), t: document.title, e: "true" }); };
  document.addEventListener("click", function (e) {
    var a = e.target.closest && e.target.closest("[data-count]");
    if (a) window.opCount(a.getAttribute("data-count"));
  });
})();
