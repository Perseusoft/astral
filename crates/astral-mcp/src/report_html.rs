//! `report.html`: a test run as one self-contained page for a person.
//!
//! No scripts, no external styles, fonts or images: the only links are the
//! run's own PNGs next to the file (thumbnails that open the full image).
//! Every value is HTML-escaped; the report it renders is already sealed
//! (`testrun::Report::sealed`). The report text is English, like every test artifact.

use std::fmt::Write as _;

use crate::testrun::{Assertion, Evidence, Report, Status, Step};

/// Escape text for HTML element content and quoted attributes.
#[must_use]
pub fn esc(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for c in s.chars() {
        match c {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&#39;"),
            _ => out.push(c),
        }
    }
    out
}

/// A run file name as a relative link: only names this crate generates
/// (`NN-slug.png`) are linked; anything else renders as text.
fn file_href(name: &str) -> Option<String> {
    let ok = !name.is_empty()
        && name.len() <= 120
        && name.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-' || b == b'.')
        && !name.contains("..")
        && std::path::Path::new(name).extension().is_some_and(|e| e == "png");
    ok.then(|| name.to_owned())
}

/// A DOM snapshot kept in place of a screenshot (`NN-slug.dom.txt`, see
/// `testrun::dom_file`) as a relative link, under the same rules.
fn dom_href(name: &str) -> Option<String> {
    let png = format!("{}.png", name.strip_suffix(".dom.txt")?);
    file_href(&png).map(|_| name.to_owned())
}

fn status_label(s: Status) -> &'static str {
    match s {
        Status::Passed => "Passed",
        Status::Failed => "Failed",
        Status::Running => "Running",
    }
}

fn ms_label(ms: u64) -> String {
    if ms < 1000 {
        format!("{ms} ms")
    } else {
        #[allow(clippy::cast_precision_loss)]
        let s = ms as f64 / 1000.0;
        format!("{s:.1} s")
    }
}

const STYLE: &str = r"
:root{--bg:#0f1115;--card:#171a21;--line:#2a2f3a;--text:#e7e9ee;--muted:#9aa3b2;--ok:#2fb67c;--bad:#e5484d;--run:#d4a72c;--code:#11141a}
@media (prefers-color-scheme: light){:root{--bg:#f6f7f9;--card:#fff;--line:#e2e5ea;--text:#16181d;--muted:#5d6675;--code:#f1f3f6}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--text);font:14px/1.5 -apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif}
main{max-width:1100px;margin:0 auto;padding:24px}
h1{font-size:22px;margin:0 0 4px}h2{font-size:16px;margin:0}h3{font-size:13px;margin:14px 0 6px;color:var(--muted);text-transform:uppercase;letter-spacing:.04em}
.meta{color:var(--muted);font-size:13px}
.badge{display:inline-block;padding:2px 10px;border-radius:999px;font-weight:600;font-size:12px;color:#fff;vertical-align:middle}
.passed{background:var(--ok)}.failed{background:var(--bad)}.running{background:var(--run)}
.summary{display:flex;gap:12px;flex-wrap:wrap;margin:16px 0 24px}
.stat{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:10px 16px;min-width:120px}
.stat b{display:block;font-size:20px}
.card{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:16px;margin:0 0 16px}
.card.failed{border-left:4px solid var(--bad)}.card.passed{border-left:4px solid var(--ok)}.card.running{border-left:4px solid var(--run)}
.head{display:flex;justify-content:space-between;align-items:center;gap:12px}
.err{background:rgba(229,72,77,.12);border:1px solid rgba(229,72,77,.4);border-radius:8px;padding:10px 12px;margin:10px 0;white-space:pre-wrap;word-break:break-word}
.shots{display:flex;gap:10px;flex-wrap:wrap}
.shots a{display:block;border:1px solid var(--line);border-radius:8px;overflow:hidden;width:260px;text-decoration:none;color:var(--muted);font-size:12px}
.shots img{display:block;width:100%;height:160px;object-fit:cover;object-position:top}
.shots span{display:block;padding:4px 8px}
ul{margin:4px 0;padding-left:20px}li{margin:2px 0}
code,pre{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12px}
pre{background:var(--code);border:1px solid var(--line);border-radius:8px;padding:8px 10px;overflow:auto;white-space:pre-wrap;word-break:break-all;margin:6px 0}
table{border-collapse:collapse;width:100%;font-size:12px}td,th{border-bottom:1px solid var(--line);padding:4px 6px;text-align:left;vertical-align:top}
.ok{color:var(--ok)}.ko{color:var(--bad)}.warn{color:var(--run)}.muted{color:var(--muted)}
details summary{cursor:pointer;color:var(--muted);margin:6px 0}
footer{color:var(--muted);font-size:12px;margin-top:24px}
.tl{display:flex;flex-direction:column;gap:10px}.act{display:flex;gap:12px;align-items:flex-start}
.thumb{position:relative;display:block;flex:0 0 260px;border:1px solid var(--line);border-radius:8px;overflow:hidden}
.thumb img{display:block;width:100%;height:auto}
.mk{position:absolute;width:16px;height:16px;margin:-8px 0 0 -8px;border-radius:50%;background:#ff3b6b;box-shadow:0 0 0 3px #fff,0 0 0 6px rgba(255,59,107,.45)}
.bx{position:absolute;border:2px solid #ff3b6b;border-radius:4px}
.player .row{display:flex;gap:8px;align-items:center;margin-top:6px}
button{background:var(--card);color:var(--text);border:1px solid var(--line);border-radius:6px;padding:2px 10px;cursor:pointer}
";

/// Render a sealed report.
#[must_use]
pub fn render(r: &Report) -> String {
    let st = r.status.as_str();
    let mut h = String::with_capacity(16 * 1024);
    let _ = write!(
        h,
        "<!doctype html><html lang=\"en\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">\
<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; img-src 'self' file: data:; media-src 'self' file:; style-src 'unsafe-inline'{}\">\
<title>{} — {} · Astral</title><style>{STYLE}</style></head><body><main>",
        if has_player(r) { "; script-src 'unsafe-inline'" } else { "" },
        esc(&r.name),
        status_label(r.status)
    );
    let _ = write!(h, "<h1>{} <span class=\"badge {st}\">{}</span></h1>", esc(&r.name), status_label(r.status));
    let _ = write!(
        h,
        "<div class=\"meta\">Run <code>{}</code> · started {} · duration {}{}</div>",
        esc(&r.id),
        esc(&crate::testrun::utc_string(r.started_at)),
        ms_label(r.duration_ms),
        r.tab_id.as_deref().map(|t| format!(" · tab <code>{}</code>", esc(t))).unwrap_or_default()
    );
    if r.test_id.is_some() || r.ticket.is_some() || r.env.is_some() {
        let _ = write!(
            h,
            "<div class=\"meta\">{}{}{}</div>",
            r.test_id.as_deref().map(|t| format!("Saved test <code>{}</code>", esc(t))).unwrap_or_default(),
            r.ticket.as_deref().map(|t| format!(" · ticket <code>{}</code>", esc(t))).unwrap_or_default(),
            r.env.as_deref().map(|e| format!(" · env <code>{}</code>", esc(e))).unwrap_or_default()
        );
    }
    let _ = write!(h, "<div class=\"meta\">{}</div>", r.git.as_ref().map_or_else(|| "Commit unknown".to_owned(), |g| esc(&g.line())));
    let s = &r.totals;
    h.push_str("<div class=\"summary\">");
    for (label, n, class) in [
        ("Steps", s.steps, ""),
        ("Passed", s.passed, "ok"),
        ("Failed", s.failed, if s.failed > 0 { "ko" } else { "" }),
        ("Assertions", s.assertions, ""),
        ("Failed assertions", s.assertions_failed, if s.assertions_failed > 0 { "ko" } else { "" }),
        ("Screenshots", s.screenshots, ""),
    ] {
        let _ = write!(h, "<div class=\"stat\"><b class=\"{class}\">{n}</b>{label}</div>");
    }
    h.push_str("</div>");
    if r.continue_on_failure {
        h.push_str("<p class=\"meta\">Mode: keep going after a failure (continueOnFailure).</p>");
    }
    if !r.summary.is_empty() {
        let _ = write!(h, "<details><summary>Markdown summary (to paste into an issue)</summary><pre>{}</pre></details>", esc(&r.summary));
    }
    if let Some(g) = &r.guide {
        let _ = write!(
            h,
            "<p class=\"meta\">User guide ({}): <a href=\"{}\">{}</a> · <a href=\"{}\">{}</a></p>",
            esc(&g.lang),
            esc(&g.html),
            esc(&g.html),
            esc(&g.md),
            esc(&g.md)
        );
    }
    for n in &r.notes {
        let _ = write!(h, "<p class=\"meta\">Note: {}</p>", esc(n));
    }
    video(&mut h, r);

    if r.error.is_some() || r.failed_assertion.is_some() || !r.assertions.is_empty() {
        let class = if r.error.is_some() || r.failed_assertion.is_some() { "failed" } else { "passed" };
        let _ = write!(h, "<section class=\"card {class}\"><div class=\"head\"><h2>Outside the steps</h2></div>");
        if let Some(e) = &r.error {
            let _ = write!(h, "<div class=\"err\"><b>Error:</b> {}</div>", esc(e));
        }
        if let Some(a) = &r.failed_assertion {
            failed_assertion(&mut h, a);
        }
        assertions(&mut h, &r.assertions);
        if let Some(ev) = &r.evidence {
            evidence(&mut h, ev);
        }
        h.push_str("</section>");
    }

    performance(&mut h, &r.performance);
    layout(&mut h, r);

    if r.steps.is_empty() {
        h.push_str("<p class=\"muted\">This test recorded no steps (use astral.step(name, async () =&gt; {…})).</p>");
    }
    for step in &r.steps {
        step_card(&mut h, step);
    }
    let _ = write!(
        h,
        "<footer>Generated by Astral (developer mode) · run_script <code>{}</code>{} · Page data is shown as captured, with credentials and passwords hidden.</footer></main></body></html>",
        esc(&r.script_run_id),
        r.client.as_deref().map(|c| format!(" · client {}", esc(c))).unwrap_or_default()
    );
    h
}

/// The viewport and layout card (#39): how the viewport was applied, and
/// one table of findings per layout check (the outlined screenshot is in
/// its step's card).
fn layout(h: &mut String, r: &Report) {
    use crate::layout::{CheckStatus, Severity};
    if r.viewport.is_none() && r.layout.is_empty() {
        return;
    }
    h.push_str("<section class=\"card\"><div class=\"head\"><h2>Viewport and layout</h2></div>");
    if let Some(v) = &r.viewport {
        let _ = write!(h, "<p>Viewport <b>{}</b> · {}</p>", esc(&v.viewport.label()), esc(&v.emulation.line()));
        for n in &v.emulation.notes {
            let _ = write!(h, "<p class=\"muted\">{}</p>", esc(n));
        }
    }
    for c in &r.layout {
        let class = match c.status {
            CheckStatus::Passed => "passed",
            CheckStatus::Failed => "failed",
            CheckStatus::Skipped => "running",
        };
        let _ = write!(
            h,
            "<p><span class=\"badge {class}\">{}</span> Layout at <b>{}</b>{} · {} errors, {} warnings</p>",
            esc(c.status.as_str()),
            esc(&c.viewport),
            if c.step > 0 { format!(" (step {})", c.step) } else { String::new() },
            c.errors,
            c.warnings
        );
        if let Some(why) = &c.reason {
            let _ = write!(h, "<p class=\"muted\">{}</p>", esc(why));
        }
        if c.findings.is_empty() {
            continue;
        }
        h.push_str("<table><tr><th>Severity</th><th>Rule</th><th>Element</th><th>Box</th><th>What</th><th>Suggested fix</th></tr>");
        for f in &c.findings {
            let _ = write!(
                h,
                "<tr><td>{}</td><td>{}</td><td><code>{}</code></td><td>{},{} {}×{}</td><td>{}</td><td><code>{}</code></td></tr>",
                if f.severity == Severity::Error { "error" } else { "warning" },
                esc(&f.rule),
                esc(&f.selector),
                f.rect.x,
                f.rect.y,
                f.rect.w,
                f.rect.h,
                esc(&f.message),
                esc(&f.fix)
            );
        }
        h.push_str("</table>");
    }
    h.push_str("</section>");
}

/// The page-performance card: one row per document, vitals rated, then the
/// navigation phases and the resources of each.
fn performance(h: &mut String, records: &[crate::perf::PerfRecord]) {
    use crate::perf::{fmt_bytes, fmt_ms, vitals_list, Rating};
    if records.is_empty() {
        return;
    }
    h.push_str("<section class=\"card\"><div class=\"head\"><h2>Performance</h2></div>");
    h.push_str("<table><tr><th>navId</th><th>Page</th><th>TTFB</th><th>FCP</th><th>LCP</th><th>CLS</th><th>INP</th><th>DOMContentLoaded</th><th>Load</th><th>Resources</th></tr>");
    for r in records {
        let _ = write!(h, "<tr><td>{}</td><td><code>{}</code></td>", r.nav_id, esc(&r.url));
        for (_, name, v) in vitals_list(&r.vitals) {
            let class = match v.rating {
                Some(Rating::Good) => "ok",
                Some(Rating::Poor) => "ko",
                Some(Rating::NeedsImprovement) => "warn",
                None => "muted",
            };
            let _ = write!(h, "<td class=\"{class}\">{}</td>", esc(&crate::testrun::vital_cell(name, v)));
        }
        let nav = r.navigation.as_ref();
        let opt = |v: Option<f64>| v.map_or_else(|| "—".to_owned(), fmt_ms);
        let _ = write!(
            h,
            "<td>{}</td><td>{}</td><td>{} · {}</td></tr>",
            opt(nav.and_then(|n| n.dom_content_loaded_ms)),
            opt(nav.and_then(|n| n.load_ms)),
            r.resources.count,
            fmt_bytes(r.resources.transfer_bytes + nav.map_or(0.0, |n| n.transfer_bytes))
        );
    }
    h.push_str("</table>");
    for r in records {
        let _ = write!(h, "<details><summary>navId {} · {}</summary><pre>{}</pre></details>", r.nav_id, esc(&r.url), esc(&crate::perf::record_lines(r)));
    }
    h.push_str("<p class=\"meta\">Web-vitals thresholds (good / needs improvement / poor): TTFB 0.8/1.8 s · FCP 1.8/3 s · LCP 2.5/4 s · CLS 0.1/0.25 · INP 200/500 ms. n/a: not measured by WebKit; —: not observed yet.</p></section>");
}

fn step_card(h: &mut String, s: &Step) {
    let st = s.status.as_str();
    let _ = write!(
        h,
        "<section class=\"card {st}\" id=\"step-{}\"><div class=\"head\"><h2>Step {} · {}</h2><span><span class=\"muted\">{}</span> <span class=\"badge {st}\">{}</span></span></div>",
        s.index,
        s.index,
        esc(&s.name),
        ms_label(s.duration_ms),
        status_label(s.status)
    );
    if let Some(e) = &s.error {
        let _ = write!(h, "<div class=\"err\"><b>Error:</b> {}</div>", esc(e));
    }
    if let Some(a) = &s.failed_assertion {
        failed_assertion(h, a);
    }
    assertions(h, &s.assertions);
    if !s.actions.is_empty() {
        h.push_str("<h3>Actions</h3><div class=\"tl\">");
        for a in &s.actions {
            h.push_str("<div class=\"act\">");
            if let Some(f) = a.shot.as_deref().and_then(dom_href) {
                let _ = write!(h, "<a class=\"thumb\" href=\"{f}\" target=\"_blank\">DOM snapshot</a>");
            } else if let Some(f) = a.shot.as_deref().and_then(file_href) {
                let _ = write!(h, "<a class=\"thumb\" href=\"{f}\" target=\"_blank\"><img src=\"{f}\" alt=\"\" loading=\"lazy\">");
                // The marker again, from the recorded coordinates, in case the
                // page's own marker did not make it into the frame.
                if let (Some(p), false) = (a.point, a.navigated) {
                    if p.vw > 0.0 && p.vh > 0.0 {
                        if let (Some(bx), Some(by), Some(bw), Some(bh)) = (p.bx, p.by, p.bw, p.bh) {
                            let _ = write!(
                                h,
                                "<span class=\"bx\" style=\"left:{:.2}%;top:{:.2}%;width:{:.2}%;height:{:.2}%\"></span>",
                                bx / p.vw * 100.0,
                                by / p.vh * 100.0,
                                bw / p.vw * 100.0,
                                bh / p.vh * 100.0
                            );
                        }
                        let _ = write!(h, "<span class=\"mk\" style=\"left:{:.2}%;top:{:.2}%\"></span>", p.x / p.vw * 100.0, p.y / p.vh * 100.0);
                    }
                }
                h.push_str("</a>");
            }
            let _ = write!(
                h,
                "<div><span class=\"{}\">{}</span> {}{} <span class=\"muted\">{}{}</span>{}{}</div></div>",
                if a.ok { "ok" } else { "ko" },
                if a.ok { "✓" } else { "✗" },
                a.caption.as_deref().map_or_else(|| format!("<code>{}</code>", esc(&a.tool)), |c| format!("<b>{}</b>", esc(c))),
                a.target.as_deref().map(|t| format!(" <code>{}</code>", esc(t))).unwrap_or_default(),
                ms_label(a.ms),
                a.point.map(|p| format!(" · ({:.0}, {:.0})", p.x, p.y)).unwrap_or_default(),
                if a.navigated { " <span class=\"muted\">· navigated</span>" } else { "" },
                a.error.as_deref().map(|e| format!("<div class=\"ko\">{}</div>", esc(e))).unwrap_or_default()
            );
        }
        h.push_str("</div>");
    }
    evidence(h, &s.evidence);
    h.push_str("</section>");
}

fn failed_assertion(h: &mut String, a: &Assertion) {
    let _ = write!(h, "<div class=\"err\"><b>Failed assertion</b> (<code>expect.{}</code>): {}", esc(&a.kind), esc(&a.description));
    if let Some(e) = &a.expected {
        let _ = write!(h, "<br>Expected: <code>{}</code>", esc(e));
    }
    if let Some(x) = &a.actual {
        let _ = write!(h, "<br>Actual: <code>{}</code>", esc(x));
    }
    if let Some(m) = &a.message {
        let _ = write!(h, "<br>{}", esc(m));
    }
    h.push_str("</div>");
}

fn assertions(h: &mut String, list: &[Assertion]) {
    if list.is_empty() {
        return;
    }
    h.push_str("<h3>Assertions</h3><ul>");
    for a in list {
        let _ = write!(
            h,
            "<li><span class=\"{}\">{}</span> <code>expect.{}</code> {}{}</li>",
            if a.pass { "ok" } else { "ko" },
            if a.pass { "✓" } else { "✗" },
            esc(&a.kind),
            esc(&a.description),
            a.message.as_deref().filter(|_| a.pass).map(|m| format!(" <span class=\"muted\">— {}</span>", esc(m))).unwrap_or_default()
        );
    }
    h.push_str("</ul>");
}

fn has_player(r: &Report) -> bool {
    r.video.as_ref().is_some_and(|v| v.frames.len() > 1)
}

/// The recording: the native video, the animated PNG, and a frame player.
fn video(h: &mut String, r: &Report) {
    let Some(v) = &r.video else { return };
    h.push_str("<section class=\"card\"><div class=\"head\"><h2>Recording</h2>");
    let _ = write!(h, "<span class=\"muted\">{} frames · {} fps · {}{}</span></div>", v.frames.len(), v.fps, ms_label(v.duration_ms), if v.truncated { " · truncated" } else { "" });
    if let Some(f) = v.mp4.as_deref().filter(|f| *f == "recording.mp4") {
        let _ = write!(h, "<video controls preload=\"metadata\" src=\"{f}\" style=\"width:100%;border-radius:8px\"></video>");
    } else if let Some(f) = v.file.as_deref().filter(|f| *f == "recording.png") {
        let _ = write!(h, "<a href=\"{f}\" target=\"_blank\"><img src=\"{f}\" alt=\"Animated recording\" style=\"width:100%;border-radius:8px;border:1px solid var(--line)\"></a>");
    }
    if has_player(r) {
        let frames: Vec<String> = v
            .frames
            .iter()
            .filter(|f| f.file.starts_with("frames/") && f.file[7..].bytes().all(|b| b.is_ascii_digit() || b == b'.' || b == b'p' || b == b'n' || b == b'g'))
            .map(|f| format!("[\"{}\",{}]", f.file, f.ts - r.started_at))
            .collect();
        let _ = write!(
            h,
            "<details><summary>Frame-by-frame player</summary><div class=\"player\"><img id=\"pf\" alt=\"\" style=\"width:100%\"><div class=\"row\"><button id=\"pp\" type=\"button\">▶</button><input id=\"pr\" type=\"range\" min=\"0\" value=\"0\" style=\"flex:1\"><span id=\"pt\" class=\"muted\"></span></div></div></details>\
<script>(function(){{var F=[{}];var i=0,t=null,img=document.getElementById('pf'),r=document.getElementById('pr'),b=document.getElementById('pp'),l=document.getElementById('pt');r.max=F.length-1;\
function show(n){{i=Math.max(0,Math.min(F.length-1,n));img.src=F[i][0];r.value=i;l.textContent=(F[i][1]/1000).toFixed(1)+' s · '+(i+1)+'/'+F.length;}}\
function play(){{if(t){{clearTimeout(t);t=null;b.textContent='▶';return;}}b.textContent='❚❚';(function step(){{if(i>=F.length-1){{t=null;b.textContent='▶';return;}}var d=F[i+1][1]-F[i][1];show(i+1);t=setTimeout(step,Math.max(30,Math.min(2000,d)));}})();}}\
r.oninput=function(){{show(+r.value);}};b.onclick=play;show(0);}})();</script>",
            frames.join(",")
        );
    }
    if !v.notes.is_empty() {
        h.push_str("<ul>");
        for n in &v.notes {
            let _ = write!(h, "<li class=\"muted\">{}</li>", esc(n));
        }
        h.push_str("</ul>");
    }
    h.push_str("</section>");
}

#[allow(clippy::too_many_lines)] // one section per kind of evidence, in page order
fn evidence(h: &mut String, e: &Evidence) {
    if e.url.is_some() || e.title.is_some() {
        let _ = write!(
            h,
            "<h3>Page</h3><div>{}{}</div>",
            e.title.as_deref().map(|t| format!("<b>{}</b><br>", esc(t))).unwrap_or_default(),
            e.url.as_deref().map(|u| format!("<code>{}</code>", esc(u))).unwrap_or_default()
        );
    }
    if !e.screenshots.is_empty() {
        h.push_str("<h3>Screenshots</h3><div class=\"shots\">");
        for s in &e.screenshots {
            let label = if s.auto { format!("{} (automatic)", s.name) } else { s.name.clone() };
            let label = if s.annotated { format!("{label} (annotated)") } else { label };
            match (file_href(&s.file), dom_href(&s.file)) {
                (_, Some(f)) => {
                    let _ = write!(h, "<a href=\"{f}\" target=\"_blank\"><span>{} (DOM snapshot)</span></a>", esc(&label));
                }
                (Some(f), None) => {
                    let _ = write!(h, "<a href=\"{f}\" target=\"_blank\"><img src=\"{f}\" alt=\"{}\" loading=\"lazy\"><span>{}</span></a>", esc(&label), esc(&label));
                }
                (None, None) => {
                    let _ = write!(h, "<span>{}</span>", esc(&label));
                }
            }
        }
        h.push_str("</div>");
    }
    if let Some(n) = &e.network {
        let _ = write!(
            h,
            "<h3>Network</h3><div>{} requests during the step · <span class=\"{}\">{} failed</span></div>",
            n.total,
            if n.failed > 0 { "ko" } else { "ok" },
            n.failed
        );
        if !n.failing.is_empty() {
            h.push_str("<table><tr><th>Method</th><th>URL</th><th>Status</th><th>Duration</th><th>Detail</th></tr>");
            for f in &n.failing {
                let g = |k: &str| f.get(k).map(|v| v.as_str().map_or_else(|| v.to_string(), str::to_owned)).unwrap_or_default();
                let mut detail = String::new();
                if let Some(e) = f.get("error").and_then(|v| v.as_str()) {
                    let _ = write!(detail, "<div class=\"ko\">{}</div>", esc(e));
                }
                for (k, label) in [("responseBody", "Response body"), ("requestBody", "Request body"), ("responseHeaders", "Response headers"), ("requestHeaders", "Request headers")] {
                    if let Some(v) = f.get(k).filter(|v| !v.is_null()) {
                        let text = v.as_str().map_or_else(|| serde_json::to_string_pretty(v).unwrap_or_default(), str::to_owned);
                        let _ = write!(detail, "<details><summary>{label}</summary><pre>{}</pre></details>", esc(&text));
                    }
                }
                let _ = write!(
                    h,
                    "<tr><td>{}</td><td><code>{}</code></td><td class=\"ko\">{}</td><td>{} ms</td><td>{detail}</td></tr>",
                    esc(&g("method")),
                    esc(&g("url")),
                    esc(&g("status")),
                    esc(&g("durationMs"))
                );
            }
            h.push_str("</table>");
        }
        if !n.lines.is_empty() {
            let _ = write!(
                h,
                "<details><summary>All requests ({}{})</summary><pre>{}</pre></details>",
                n.lines.len(),
                if n.truncated { ", truncated" } else { "" },
                esc(&n.lines.join("\n"))
            );
        }
    }
    if !e.console.is_empty() {
        h.push_str("<h3>Console (errors and warnings)</h3><ul>");
        for c in &e.console {
            let _ = write!(
                h,
                "<li><span class=\"{}\">{}{}</span> {}{}</li>",
                if c.level == "error" { "ko" } else { "muted" },
                esc(&c.level),
                c.kind.as_deref().map(|k| format!("/{}", esc(k))).unwrap_or_default(),
                esc(&c.text),
                c.source.as_deref().map(|s| format!(" <span class=\"muted\">@{}</span>", esc(s))).unwrap_or_default()
            );
        }
        h.push_str("</ul>");
    }
    if !e.errors.is_empty() {
        h.push_str("<h3>Error Inbox</h3><ul>");
        for g in &e.errors {
            let _ = write!(
                h,
                "<li><code>{}</code> <b>{}</b> ×{} {}{}{}</li>",
                esc(&g.id),
                esc(&g.kind),
                g.count,
                esc(&g.message),
                g.action.as_deref().map(|a| format!(" <span class=\"muted\">| after {}</span>", esc(a))).unwrap_or_default(),
                g.at.as_deref().map(|a| format!(" <span class=\"muted\">| at {}</span>", esc(a))).unwrap_or_default()
            );
        }
        h.push_str("</ul>");
    }
    if !e.error_details.is_empty() {
        let _ = write!(
            h,
            "<details><summary>Error details ({}) — stack, request and redacted response</summary><pre>{}</pre></details>",
            e.error_details.len(),
            esc(&serde_json::to_string_pretty(&e.error_details).unwrap_or_default())
        );
    }
    if let Some(d) = &e.debug {
        let _ = write!(h, "<details><summary>For debugging with an agent (MCP)</summary><pre>{}</pre></details>", esc(&serde_json::to_string_pretty(d).unwrap_or_default()));
    }
    if !e.notes.is_empty() {
        h.push_str("<h3>Notes</h3><ul>");
        for n in &e.notes {
            let _ = write!(h, "<li class=\"muted\">{}</li>", esc(n));
        }
        h.push_str("</ul>");
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testrun::{Action, NetEvidence, Shot};
    use serde_json::json;

    #[test]
    fn performance_is_rated_per_navigation_in_html_and_markdown() {
        let now = 1_793_806_212_000;
        let mut r = Report::new("20261104-153012-perf".into(), "Perf".into(), now, "abcd".into());
        let snap = json!({
            "doc": "d1", "url": "https://app.example/login?<x>", "timeOrigin": now + 10, "phase": "loaded",
            "types": ["event", "largest-contentful-paint", "navigation", "paint", "resource"],
            "nav": {"type": "navigate", "ttfb": 950, "dcl": 1200, "load": 2100, "transfer": 4000},
            "fcp": 1000, "lcp": 4500, "interactions": 0, "res": {"script": {"count": 2, "transfer": 2048}}
        });
        let mut p = crate::perf::parse_perf(Some(&snap), now + 3000).unwrap();
        p.nav_id = 4;
        r.performance.push(p);
        r.finish(now + 5000);
        let html = render(&r);
        assert!(html.contains("<h2>Performance</h2>"), "{html}");
        assert!(html.contains("<td class=\"ko\">4.50 s (poor)</td>") && html.contains("<td class=\"warn\">950 ms (needs improvement)</td>"), "{html}");
        assert!(html.contains("<td class=\"muted\">n/a</td>"), "CLS is unsupported in WebKit");
        assert!(!html.contains("<x>"), "escaped");
        let md = r.markdown(std::path::Path::new("/tmp/run"));
        assert!(md.contains("#### Performance per navigation") && md.contains("| 4 | `/login` | 950 ms (needs improvement) | 1.00 s (good) | 4.50 s (poor) | n/a | — | 2.10 s |"), "{md}");
        let back: Report = serde_json::from_str(&serde_json::to_string(&r).unwrap()).unwrap();
        assert_eq!(back.performance[0].vitals.lcp.value, Some(4500.0));
    }

    #[test]
    fn the_layout_card_lists_findings_escaped_and_says_how_the_viewport_was_applied() {
        use crate::layout::{parse_probe, Emulation, Viewport, ViewportRun};
        let mut r = Report::new("20261109-101010-rwd".into(), "RWD".into(), 1_793_806_212_000, "abcd".into());
        let vp = Viewport::preset("mobile").unwrap();
        r.viewport = Some(ViewportRun { emulation: Emulation::resized(&vp), viewport: vp });
        let raw = serde_json::json!({"findings": [{"rule": "overlap", "severity": "error", "selector": "#a<b>", "rect": {"x": 1, "y": 2, "w": 3, "h": 4}, "message": "overlaps #b", "fix": "gap"}], "errors": 1});
        let mut c = parse_probe(&raw, Some("mobile")).unwrap();
        c.step = 2;
        r.layout.push(c);
        r.layout.push(crate::layout::LayoutCheck::skipped("tablet", crate::layout::NO_LAYOUT));
        let html = render(&r);
        assert!(html.contains("<h2>Viewport and layout</h2>"));
        assert!(html.contains("size resized, dpr notEmulated, touch notEmulated, userAgent notEmulated"), "{html}");
        assert!(html.contains("<code>#a&lt;b&gt;</code>") && !html.contains("#a<b>"));
        assert!(html.contains("Layout at <b>mobile</b> (step 2) · 1 errors") && html.contains(">skipped</span> Layout at <b>tablet</b>"));
        let md = r.markdown(std::path::Path::new("/r"));
        assert!(md.contains("- Viewport: mobile 390x844 @3x touch") && md.contains("layout [mobile]: failed"), "{md}");
    }

    #[test]
    fn renders_escaped_english_and_links_only_our_files() {
        let mut r = Report::new("20261104-153012-login".into(), "Login <script>alert(1)</script>".into(), 1_793_806_212_000, "abcd".into());
        r.steps.push(Step {
            index: 1,
            name: "Pay".into(),
            status: Status::Failed,
            started_at: 0,
            ended_at: 0,
            duration_ms: 1500,
            error: Some("expect.request: no POST /api/pay 2xx".into()),
            failed_assertion: Some(Assertion { kind: "request".into(), description: "POST /api/pay 2xx".into(), pass: false, expected: Some("2xx".into()), actual: Some("500".into()), message: None, ts: 0 }),
            assertions: vec![],
            actions: vec![Action {
                tool: "click".into(),
                target: Some("button \"Pay\"".into()),
                detail: None,
                ok: true,
                error: None,
                ms: 120,
                ts: 0,
                caption: Some("click «Pay»".into()),
                point: Some(crate::testrun::Point { x: 450.0, y: 350.0, vw: 900.0, vh: 700.0, bx: Some(400.0), by: Some(330.0), bw: Some(100.0), bh: Some(40.0) }),
                shot: Some("02-pay-a1.png".into()),
                navigated: false,
                guide_shot: None,
                guide_caption: None,
            }],
            evidence: Evidence {
                url: Some("http://127.0.0.1:4555/".into()),
                title: Some("DevLab".into()),
                screenshots: vec![
                    Shot { file: "01-pay.png".into(), name: "failure".into(), auto: true, bytes: 1, ts: 0, annotated: false },
                    Shot { file: "../../evil.png".into(), name: "x".into(), auto: false, bytes: 1, ts: 0, annotated: false },
                    Shot { file: "03-step1-failure.dom.txt".into(), name: "failure".into(), auto: true, bytes: 1, ts: 0, annotated: false },
                    Shot { file: "../x.dom.txt".into(), name: "y".into(), auto: true, bytes: 1, ts: 0, annotated: false },
                ],
                network: Some(NetEvidence { total: 3, failed: 1, lines: vec!["4 POST /api/pay 500 90ms".into()], failing: vec![json!({"method": "POST", "url": "/api/pay", "status": 500, "durationMs": 90, "responseBody": "{\"error\":\"card declined\"}"})], truncated: false }),
                ..Evidence::default()
            },
        });
        r.finish(1_793_806_214_000);
        let html = render(&r);
        assert!(html.starts_with("<!doctype html>") && html.contains("lang=\"en\""));
        assert!(!html.contains("<script>alert(1)</script>") && html.contains("&lt;script&gt;"));
        assert!(html.contains("Failed") && html.contains("Step 1 · Pay") && html.contains("Failed assertion") && html.contains("Actual: <code>500</code>"));
        assert!(html.contains("<img src=\"01-pay.png\"") && !html.contains("evil.png\""), "only our own file names become links");
        assert!(html.contains("<a href=\"03-step1-failure.dom.txt\" target=\"_blank\"><span>failure (automatic) (DOM snapshot)</span></a>"), "a DOM snapshot is linked, never an image");
        assert!(!html.contains("href=\"../x.dom.txt\""));
        assert!(html.contains("card declined") && html.contains("1 failed"));
        assert!(html.contains("2026-11-04 15:30:12 UTC"));
        assert!(!html.contains("<script"), "no scripts without a recording");
        assert!(html.contains("class=\"mk\" style=\"left:50.00%;top:50.00%\""), "the click marker is drawn from the recorded point");
        assert!(html.contains("click «Pay»") && html.contains("02-pay-a1.png"));
        let mut v = r.clone();
        v.video = Some(crate::testrun::Video {
            file: Some("recording.png".into()),
            mp4: None,
            frames: vec![crate::testrun::Frame { file: "frames/000001.png".into(), ts: r.started_at }, crate::testrun::Frame { file: "frames/000002.png".into(), ts: r.started_at + 250 }],
            fps: 4,
            duration_ms: 500,
            bytes: 10,
            truncated: false,
            notes: vec![],
        });
        let html = render(&v);
        assert!(html.contains("<img src=\"recording.png\"") && html.contains("[\"frames/000002.png\",250]") && html.contains("script-src 'unsafe-inline'"));
    }
}
