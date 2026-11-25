/**
 * The /admin/downloads page: one self-contained HTML document (inline CSS and JS,
 * no external requests). The CSP names the exact hashes of the inline style and
 * script, so nothing else can run. The script builds the DOM with textContent
 * and createElement only (no innerHTML).
 */

const CSS = String.raw`
:root{color-scheme:light dark;--bg:#f6f7f9;--fg:#14181f;--muted:#5b6472;--card:#fff;--line:#dde1e7;--c1:#0b7a8a;--c2:#c2611b;--btn:#e8ebf0;--btn-on:#14181f;--btn-on-fg:#fff}
@media (prefers-color-scheme:dark){:root{--bg:#0e1116;--fg:#e8ebf0;--muted:#98a2b3;--card:#171b22;--line:#2b323d;--c1:#3cc4d6;--c2:#f0a05c;--btn:#232933;--btn-on:#e8ebf0;--btn-on-fg:#0e1116}}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--fg);font:15px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
main{max-width:980px;margin:0 auto;padding:20px 16px 48px}
h1{font-size:1.5rem;margin:0 0 4px}
h2{font-size:1.05rem;margin:28px 0 10px}
.note{color:var(--muted);margin:0 0 16px;font-size:.9rem}
.bar{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin:12px 0}
.bar span{color:var(--muted);font-size:.9rem;margin-right:4px}
button{font:inherit;border:1px solid var(--line);background:var(--btn);color:var(--fg);border-radius:8px;padding:8px 14px;min-height:40px;cursor:pointer}
button[aria-pressed="true"]{background:var(--btn-on);color:var(--btn-on-fg);border-color:var(--btn-on)}
button:focus-visible,summary:focus-visible{outline:3px solid var(--c1);outline-offset:2px}
.cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:12px}
.card{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:14px 16px}
.card b{display:block;font-size:1.8rem;line-height:1.2}
.card small{color:var(--muted)}
.scroll{overflow-x:auto;background:var(--card);border:1px solid var(--line);border-radius:12px}
table{width:100%;border-collapse:collapse;font-variant-numeric:tabular-nums}
th,td{padding:9px 14px;text-align:right;border-bottom:1px solid var(--line);white-space:nowrap}
th:first-child,td:first-child{text-align:left}
tr:last-child td{border-bottom:0}
th{font-weight:600;color:var(--muted);font-size:.85rem}
th.rowh{color:var(--fg);font-size:inherit;font-weight:500}
.chart{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:12px}
svg{display:block;width:100%;height:auto}
.axis{stroke:var(--line);stroke-width:1}
.tick{fill:var(--muted);font-size:11px}
.s1{stroke:var(--c1);fill:none;stroke-width:2.5}
.s2{stroke:var(--c2);fill:none;stroke-width:2.5}
.d1{fill:var(--c1)}
.d2{fill:var(--c2)}
.legend{display:flex;gap:16px;margin:8px 4px 0;font-size:.9rem}
.legend i{display:inline-block;width:12px;height:12px;border-radius:3px;margin-right:6px;vertical-align:-1px}
.l1{background:var(--c1)}
.l2{background:var(--c2)}
details{margin-top:10px}
summary{cursor:pointer;color:var(--muted)}
#status{min-height:1.5em;color:var(--muted)}
#status.err{color:#c0392b}
@media (max-width:520px){main{padding:14px 10px 40px}th,td{padding:8px 10px}.card b{font-size:1.5rem}}
`;

const JS = String.raw`
(function () {
  "use strict";
  var OS = [
    ["macos-arm64", "macOS Apple Silicon"],
    ["macos-x64", "macOS Intel"],
    ["windows-nsis", "Windows (exe)"],
    ["windows-msi", "Windows (msi)"],
    ["linux-appimage", "Linux AppImage"],
    ["linux-deb", "Linux deb"]
  ];
  var RANGES = [[7, "7 días"], [30, "30 días"], [90, "90 días"], [0, "Todo"]];
  var NS = "http://www.w3.org/2000/svg";
  var fmt = new Intl.NumberFormat("es");
  var current = 30;

  function $(id) { return document.getElementById(id); }
  function el(tag, text, cls) {
    var e = document.createElement(tag);
    if (text !== undefined && text !== null) e.textContent = text;
    if (cls) e.className = cls;
    return e;
  }
  function sv(tag, attrs) {
    var e = document.createElementNS(NS, tag);
    for (var k in attrs) if (Object.prototype.hasOwnProperty.call(attrs, k)) e.setAttribute(k, String(attrs[k]));
    return e;
  }
  function clear(node) { while (node.firstChild) node.removeChild(node.firstChild); }
  function n(v) { return fmt.format(v || 0); }

  function dayString(offsetDays) {
    var d = new Date();
    d.setUTCDate(d.getUTCDate() - offsetDays);
    return d.toISOString().slice(0, 10);
  }
  function addDays(day, k) {
    var d = new Date(day + "T00:00:00Z");
    d.setUTCDate(d.getUTCDate() + k);
    return d.toISOString().slice(0, 10);
  }

  function table(headers, rows, caption) {
    var t = el("table");
    if (caption) t.appendChild(el("caption", caption, "sr"));
    var thead = el("thead");
    var hr = el("tr");
    headers.forEach(function (h) { var th = el("th", h); th.setAttribute("scope", "col"); hr.appendChild(th); });
    thead.appendChild(hr);
    t.appendChild(thead);
    var tb = el("tbody");
    rows.forEach(function (r) {
      var tr = el("tr");
      r.forEach(function (c, i) {
        if (i === 0) { var th = el("th", c); th.setAttribute("scope", "row"); th.className = "rowh"; tr.appendChild(th); }
        else tr.appendChild(el("td", typeof c === "number" ? n(c) : c));
      });
      tb.appendChild(tr);
    });
    t.appendChild(tb);
    return t;
  }

  function sumBy(rows, key, kind) {
    var out = {};
    rows.forEach(function (r) { if (r.kind === kind) out[r[key]] = (out[r[key]] || 0) + r.hits; });
    return out;
  }
  function total(map) { var s = 0; for (var k in map) s += map[k]; return s; }

  function renderCards(data) {
    var dl = total(sumBy(data.by_platform, "platform", "download"));
    var up = total(sumBy(data.by_platform, "platform", "update"));
    var ck = total(sumBy(data.by_platform, "platform", "check"));
    var box = $("cards");
    clear(box);
    [["Descargas", dl, "instaladores desde la web"], ["Actualizaciones", up, "descargas de actualización dentro de la app"], ["Comprobaciones", ck, "peticiones de latest.json de la app (no son usuarios)"]].forEach(function (c) {
      var card = el("div", null, "card");
      card.appendChild(el("small", c[0]));
      card.appendChild(el("b", n(c[1])));
      card.appendChild(el("small", c[2]));
      box.appendChild(card);
    });
  }

  function renderOs(data) {
    var dl = sumBy(data.by_platform, "platform", "download");
    var up = sumBy(data.by_platform, "platform", "update");
    var rows = OS.map(function (o) { return [o[1], dl[o[0]] || 0, up[o[0]] || 0]; });
    var other = (dl.unknown || 0) + (up.unknown || 0);
    if (other) rows.push(["Otros", dl.unknown || 0, up.unknown || 0]);
    var host = $("os");
    clear(host);
    host.appendChild(table(["Sistema", "Descargas", "Actualizaciones"], rows, "Descargas y actualizaciones por sistema operativo"));
  }

  function renderVersions(data) {
    var dl = sumBy(data.by_version, "version", "download");
    var up = sumBy(data.by_version, "version", "update");
    var ck = sumBy(data.by_version, "version", "check");
    var seen = {}, order = [];
    data.by_version.forEach(function (r) { if (r.version !== "-" && !seen[r.version]) { seen[r.version] = 1; order.push(r.version); } });
    var rows = order.slice().reverse().map(function (v) { return [v, dl[v] || 0, up[v] || 0]; });
    var host = $("versions");
    clear(host);
    if (!rows.length) { host.appendChild(el("p", "Sin datos en este rango.", "note")); return; }
    var wrap = el("div", null, "scroll");
    wrap.appendChild(table(["Versión", "Descargas", "Actualizaciones"], rows, "Descargas y actualizaciones por versión"));
    host.appendChild(wrap);
    void ck;
  }

  function seriesByDay(data) {
    var dl = {}, up = {}, days = [];
    data.by_day.forEach(function (r) {
      if (r.kind === "download") dl[r.day] = (dl[r.day] || 0) + r.hits;
      else if (r.kind === "update") up[r.day] = (up[r.day] || 0) + r.hits;
      else return;
      days.push(r.day);
    });
    days.sort();
    var start, end = current ? dayString(0) : (days.length ? days[days.length - 1] : dayString(0));
    start = current ? dayString(current - 1) : (days.length ? days[0] : end);
    var out = [];
    for (var d = start, guard = 0; d <= end && guard < 4000; d = addDays(d, 1), guard++) out.push({ day: d, dl: dl[d] || 0, up: up[d] || 0 });
    return out;
  }

  function niceMax(v) {
    if (v <= 5) return 5;
    var p = Math.pow(10, Math.floor(Math.log(v) / Math.LN10));
    var m = [1, 2, 5, 10];
    for (var i = 0; i < m.length; i++) if (v <= m[i] * p) return m[i] * p;
    return 10 * p;
  }

  function renderChart(data) {
    var pts = seriesByDay(data);
    var host = $("chart");
    clear(host);
    var any = pts.some(function (p) { return p.dl || p.up; });
    var W = 640, H = 230, L = 40, R = 12, T = 12, B = 28;
    var max = niceMax(Math.max.apply(null, pts.map(function (p) { return Math.max(p.dl, p.up); }).concat([1])));
    var svg = sv("svg", { viewBox: "0 0 " + W + " " + H, role: "img", "aria-label": "Descargas y actualizaciones por día. " + (any ? "Los mismos datos están en la tabla de debajo." : "Sin datos en este rango.") });
    function x(i) { return pts.length < 2 ? (L + (W - L - R) / 2) : L + i * (W - L - R) / (pts.length - 1); }
    function y(v) { return T + (H - T - B) * (1 - v / max); }
    [0, 0.5, 1].forEach(function (f) {
      var yy = y(max * f);
      svg.appendChild(sv("line", { x1: L, x2: W - R, y1: yy, y2: yy, "class": "axis" }));
      var t = sv("text", { x: L - 6, y: yy + 4, "text-anchor": "end", "class": "tick" });
      t.textContent = n(Math.round(max * f));
      svg.appendChild(t);
    });
    if (pts.length) {
      [0, pts.length - 1].forEach(function (i, k) {
        var t = sv("text", { x: x(i), y: H - 8, "text-anchor": k === 0 ? "start" : "end", "class": "tick" });
        t.textContent = pts[i].day;
        svg.appendChild(t);
      });
    }
    function line(key, cls, dot) {
      var d = pts.map(function (p, i) { return (i ? "L" : "M") + x(i).toFixed(1) + " " + y(p[key]).toFixed(1); }).join(" ");
      if (pts.length) svg.appendChild(sv("path", { d: d, "class": cls }));
      if (pts.length <= 40) pts.forEach(function (p, i) {
        var c = sv("circle", { cx: x(i).toFixed(1), cy: y(p[key]).toFixed(1), r: 3.5, "class": dot });
        var tt = sv("title", {});
        tt.textContent = p.day + ": " + n(p[key]);
        c.appendChild(tt);
        svg.appendChild(c);
      });
    }
    line("dl", "s1", "d1");
    line("up", "s2", "d2");
    host.appendChild(svg);
    var lg = el("div", null, "legend");
    var a = el("span"); a.appendChild(el("i", null, "l1")); a.appendChild(document.createTextNode("Descargas"));
    var b = el("span"); b.appendChild(el("i", null, "l2")); b.appendChild(document.createTextNode("Actualizaciones"));
    lg.appendChild(a); lg.appendChild(b);
    host.appendChild(lg);
    var det = el("details");
    det.appendChild(el("summary", "Ver los datos del gráfico en una tabla"));
    var rows = pts.slice().reverse().filter(function (p) { return p.dl || p.up; }).map(function (p) { return [p.day, p.dl, p.up]; });
    var wrap = el("div", null, "scroll");
    wrap.appendChild(table(["Día (UTC)", "Descargas", "Actualizaciones"], rows.length ? rows : [["Sin datos", 0, 0]], "Descargas y actualizaciones por día"));
    det.appendChild(wrap);
    host.appendChild(det);
  }

  function setStatus(text, isErr) {
    var s = $("status");
    s.textContent = text;
    s.className = isErr ? "err" : "";
  }

  function load() {
    var qs = current ? "?from=" + dayString(current - 1) : "";
    setStatus("Cargando…", false);
    fetch("/admin/api/stats" + qs, { credentials: "same-origin", headers: { accept: "application/json" } })
      .then(function (r) {
        if (!r.ok) throw new Error("HTTP " + r.status);
        return r.json();
      })
      .then(function (data) {
        renderCards(data); renderOs(data); renderVersions(data); renderChart(data);
        setStatus("Actualizado " + new Date().toLocaleTimeString("es") + ".", false);
      })
      .catch(function (e) { setStatus("No se pudieron cargar los datos (" + e.message + ").", true); });
  }

  function buildButtons() {
    var box = $("ranges");
    RANGES.forEach(function (r) {
      var b = el("button", r[1]);
      b.type = "button";
      b.setAttribute("aria-pressed", String(r[0] === current));
      b.addEventListener("click", function () {
        current = r[0];
        Array.prototype.forEach.call(box.querySelectorAll("button"), function (x, i) { x.setAttribute("aria-pressed", String(RANGES[i][0] === current)); });
        load();
      });
      box.appendChild(b);
    });
  }

  buildButtons();
  load();
})();
`;

const SHELL_CSS_EXTRA = ".sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}";

async function sha256Base64(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  let bin = "";
  for (const b of new Uint8Array(digest)) bin += String.fromCharCode(b);
  return btoa(bin);
}

const BODY = `<main>
<h1>Descargas de Astral</h1>
<p class="note">Números aproximados: cuentan descargas, no instalaciones; no guardamos datos personales.</p>
<div class="bar" role="group" aria-label="Rango de fechas"><span>Rango:</span><span id="ranges" class="bar"></span></div>
<p id="status" role="status" aria-live="polite"></p>
<div id="cards" class="cards"></div>
<h2>Por sistema operativo</h2>
<div id="os" class="scroll"></div>
<h2>Por versión</h2>
<div id="versions"></div>
<h2>Por día</h2>
<div id="chart" class="chart"></div>
</main>`;

export async function dashboardResponse(): Promise<Response> {
  const css = CSS + SHELL_CSS_EXTRA;
  const [cssHash, jsHash] = await Promise.all([sha256Base64(css), sha256Base64(JS)]);
  const html = `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>Descargas de Astral</title>
<style>${css}</style>
</head>
<body>
${BODY}
<script>${JS}</script>
</body>
</html>`;
  const csp = [
    "default-src 'none'",
    `script-src 'sha256-${jsHash}'`,
    `style-src 'sha256-${cssHash}'`,
    "connect-src 'self'",
    "img-src data:",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
  ].join("; ");
  return new Response(html, {
    status: 200,
    headers: {
      "content-type": "text/html; charset=utf-8",
      "content-security-policy": csp,
      "cache-control": "no-store",
      "x-robots-tag": "noindex, nofollow",
      "referrer-policy": "no-referrer",
      "x-content-type-options": "nosniff",
    },
  });
}
