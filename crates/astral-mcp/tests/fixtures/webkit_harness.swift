// WKWebView harness for js/agent.js and js/capture.js (macOS). Measures what
// devmcp/webkit.rs relies on: isolated-world invisibility to the page,
// PerformanceObserver from the isolated world, click/type reaching page
// listeners, capture drain + redaction, storage neutering, CSP, snapshots of
// off-screen views, removing user scripts by marker — and, for native input,
// the exact delivery devmcp/webkit.rs uses (NSEvents handed to
// -[WKWebView mouseDown:/keyDown:]): isTrusted, obscured-target detection,
// non-ASCII typing, a click that navigates, off-screen views, and whether any
// of it activates the app or steals focus (this harness runs as an
// accessory app that is never activated).
//
//   python3 tests/fixtures/server.py 18765 &
//   swiftc -O tests/fixtures/webkit_harness.swift -o /tmp/devmcp-harness
//   /tmp/devmcp-harness js 18765            # JSON results, then PASS/FAIL lines; exit 1 on a failure
//   /tmp/devmcp-harness js 18765 live-hn    # also measure the live news.ycombinator.com (needs network)

import AppKit
import WebKit

let jsDir = CommandLine.arguments[1]
let port = CommandLine.arguments[2]
let liveHN = CommandLine.arguments.contains("live-hn")
let agentJS = try! String(contentsOfFile: jsDir + "/agent.js", encoding: .utf8)
let captureJS = try! String(contentsOfFile: jsDir + "/capture.js", encoding: .utf8)
    .replacingOccurrences(of: "__ASTRAL_DEVMCP_KEY__", with: "\"__k_abc123\"")
    .replacingOccurrences(of: "__ASTRAL_DEVMCP_CFG__", with: "{\"bodies\":true}")

let world = WKContentWorld.world(name: "astral-devmcp")
var results: [String: Any] = [:]
var checks: [(String, Bool, String)] = []
func check(_ name: String, _ ok: Bool, _ detail: @autoclosure () -> String = "") { checks.append((name, ok, ok ? "" : detail())) }
func log(_ s: String) { FileHandle.standardError.write((s + "\n").data(using: .utf8)!) }

class Nav: NSObject, WKNavigationDelegate {
    var onFinish: (() -> Void)?
    var events: [(String, Double)] = []
    var t0 = ProcessInfo.processInfo.systemUptime
    func mark(_ s: String) { events.append((s, (ProcessInfo.processInfo.systemUptime - t0) * 1000)) }
    func webView(_ w: WKWebView, didStartProvisionalNavigation n: WKNavigation!) { mark("start") }
    func webView(_ w: WKWebView, didCommit n: WKNavigation!) { mark("commit") }
    func webView(_ w: WKWebView, didFinish n: WKNavigation!) { mark("finish"); let f = onFinish; onFinish = nil; f?() }
}

let app = NSApplication.shared
app.setActivationPolicy(.accessory)
let win = NSWindow(contentRect: NSRect(x: 100, y: 100, width: 900, height: 700), styleMask: [.titled], backing: .buffered, defer: false)
let cfg = WKWebViewConfiguration()
let ucc = cfg.userContentController
// A stand-in for wry/Tauri's own scripts, to prove removal-by-marker keeps them.
ucc.addUserScript(WKUserScript(source: "window.__tauriLike = 1;", injectionTime: .atDocumentStart, forMainFrameOnly: false))
ucc.addUserScript(WKUserScript(source: agentJS, injectionTime: .atDocumentStart, forMainFrameOnly: true, in: world))
ucc.addUserScript(WKUserScript(source: captureJS, injectionTime: .atDocumentStart, forMainFrameOnly: true, in: .page))
let wv = WKWebView(frame: NSRect(x: 0, y: 0, width: 900, height: 660), configuration: cfg)
// Astral's own UI holds first responder, as the chat box would.
let other = NSTextField(frame: NSRect(x: 0, y: 660, width: 900, height: 40))
let nav = Nav()
wv.navigationDelegate = nav
win.contentView!.addSubview(wv)
win.contentView!.addSubview(other)
win.orderFront(nil)
win.makeFirstResponder(other)

func call(_ body: String, _ args: [String: Any] = [:], _ w: WKContentWorld = world, _ done: @escaping (Any?) -> Void) {
    wv.callAsyncJavaScript(body, arguments: args, in: nil, in: w) { r in
        switch r {
        case .success(let v): done(v)
        case .failure(let e): done("ERROR: \(e)")
        }
    }
}
func op(_ name: String, _ args: String, _ done: @escaping (String) -> Void) {
    call(agentJS + "\nreturn await globalThis.__astralDev.call(op, args);", ["op": name, "args": args]) { v in done(v as? String ?? "NON-STRING: \(String(describing: v))") }
}
func value(_ s: String) -> [String: Any] {
    guard let d = s.data(using: .utf8), let o = try? JSONSerialization.jsonObject(with: d) as? [String: Any] else { return [:] }
    return (o["value"] as? [String: Any]) ?? [:]
}
func ok(_ s: String) -> Bool { s.hasPrefix("{\"ok\":true") }
func json(_ o: Any) -> String { String(data: try! JSONSerialization.data(withJSONObject: o), encoding: .utf8)! }
func up() -> TimeInterval { ProcessInfo.processInfo.systemUptime }
func appState() -> String { "active=\(NSApp.isActive) key=\(win.isKeyWindow)" }

// ── Native delivery: what devmcp/webkit.rs does ─────────────────────────────
var evn = 1
func nativeClick(_ x: Double, _ y: Double, count: Int = 1) {
    let z = wv.pageZoom * wv.magnification
    let pv = wv.isFlipped ? NSPoint(x: x * z, y: y * z) : NSPoint(x: x * z, y: wv.bounds.height - y * z)
    let p = wv.convert(pv, to: nil)
    for i in 1...count {
        for t in [NSEvent.EventType.leftMouseDown, .leftMouseUp] {
            let e = NSEvent.mouseEvent(with: t, location: p, modifierFlags: [], timestamp: up(), windowNumber: win.windowNumber, context: nil, eventNumber: evn, clickCount: i, pressure: t == .leftMouseDown ? 1 : 0)!
            evn += 1
            if t == .leftMouseDown { wv.mouseDown(with: e) } else { wv.mouseUp(with: e) }
        }
    }
}
func nativeKey(_ chars: String, _ code: UInt16) {
    for t in [NSEvent.EventType.keyDown, .keyUp] {
        let e = NSEvent.keyEvent(with: t, location: .zero, modifierFlags: [], timestamp: up(), windowNumber: win.windowNumber, context: nil, characters: chars, charactersIgnoringModifiers: chars, isARepeat: false, keyCode: code)!
        if t == .keyDown { wv.keyDown(with: e) } else { wv.keyUp(with: e) }
    }
}
func nativeType(_ s: String) { for ch in s { nativeKey(String(ch), 0) } }

var steps: [(@escaping () -> Void) -> Void] = []
func run(_ i: Int) {
    if i >= steps.count {
        let data = try! JSONSerialization.data(withJSONObject: results, options: [.prettyPrinted, .sortedKeys])
        print(String(data: data, encoding: .utf8)!)
        var failed = 0
        for (n, okk, d) in checks { print((okk ? "PASS " : "FAIL ") + n + (okk ? "" : ": " + d)); if !okk { failed += 1 } }
        print(failed == 0 ? "ALL PASS (\(checks.count))" : "\(failed) FAILED")
        exit(failed == 0 ? 0 : 1)
    }
    let step = steps[i]; step({ DispatchQueue.main.async { run(i + 1) } })
}
func after(_ s: Double, _ f: @escaping () -> Void) { DispatchQueue.main.asyncAfter(deadline: .now() + s, execute: f) }
func load(_ path: String, _ next: @escaping () -> Void) { nav.onFinish = { after(0.6, next) }; wv.load(URLRequest(url: URL(string: path.hasPrefix("http") ? path : "http://127.0.0.1:\(port)\(path)")!)) }

// ═══ Part 1: page.html — isolation, capture, actions by locator ═══════════
steps.append { next in load("/page.html", next) }
steps.append { next in call("return [window.pageSeesAgent, typeof globalThis.__astralDev, typeof window.__k_abc123, Object.keys(window).includes('__k_abc123'), window.__tauriLike]", [:], .page) { v in
    results["1_page_view"] = "\(v ?? "nil")"; check("the page cannot see the agent library", "\(v ?? "")".contains("undefined")); next() } }
steps.append { next in op("snapshot", "{\"compact\":true}") { s in
    results["2_snapshot"] = value(s)["tree"] ?? s
    let t = value(s)["tree"] as? String ?? ""
    check("snapshot shows the form by role and name", t.contains("textbox \"Email\"") && t.contains("button \"Do it\""), t)
    check("snapshot hides password values", t.contains("[password]") && !t.contains("hunter2"), t)
    next() } }
steps.append { next in op("snapshot", "{}") { s in
    let a = value(s)["tree"] as? String ?? ""
    op("snapshot", "{}") { s2 in
        let b = value(s2)["tree"] as? String ?? ""
        check("a second full snapshot does not renumber refs", a == b, "\(a)\n---\n\(b)")
        next() } } }
// 3. Type by locator; the React-like tracker sees it.
steps.append { next in op("type", "{\"locator\":{\"role\":\"textbox\",\"name\":\"Email\"},\"text\":\"agent@x.com\"}") { s in results["3_type_email"] = s; next() } }
steps.append { next in call("return [document.getElementById('email').value, document.body.dataset.reactChange]", [:], .page) { v in
    results["3b_after_type_pageview"] = "\(v ?? "nil")"; check("synthetic type reaches a React-style tracker", "\(v ?? "")".contains("fired:agent@x.com")); next() } }
steps.append { next in op("type", "{\"locator\":{\"role\":\"textbox\",\"name\":\"Password\"},\"text\":\"x\"}") { s in
    results["3c_type_password_refused"] = s; check("typing into a password field is refused by default", s.contains("password field is off"), s); next() } }
// 4. Ambiguous and missing locators explain themselves.
steps.append { next in op("click", "{\"locator\":{\"role\":\"button\"}}") { s in
    results["4a_ambiguous"] = s; check("an ambiguous locator lists candidates with refs", s.contains("elements match") && s.contains("[ref=e"), s); next() } }
steps.append { next in op("find", "{\"role\":\"button\",\"name\":\"Do it\",\"exact\":true}") { s in
    results["4b_find"] = s; check("find returns one match with a ref", (value(s)["count"] as? Int) == 1, s); next() } }
steps.append { next in op("click", "{\"locator\":{\"role\":\"button\",\"name\":\"Do it\"}}") { s in results["4c_click"] = s
    check("action results carry a fingerprint", s.contains("\"fingerprint\"") && s.contains("\"textHash\"") && s.contains("\"css\":\"#btn\""), s); next() } }
steps.append { next in call("return document.body.dataset.clicked", [:], .page) { v in check("a locator click reaches the page", "\(v ?? "")" == "yes", "\(v ?? "nil")"); next() } }
// 5. select + submit via type.
steps.append { next in op("select", "{\"locator\":{\"role\":\"combobox\",\"name\":\"Fruit\"},\"values\":[\"Banana\"]}") { s in results["5_select"] = s; next() } }
steps.append { next in op("type", "{\"locator\":{\"role\":\"textbox\",\"name\":\"Email\"},\"text\":\"z@x.com\",\"submit\":true}") { s in results["5b_type_submit"] = s; next() } }
steps.append { next in call("return document.body.dataset.submitted", [:], .page) { v in results["5c_submitted"] = "\(v ?? "nil")"; next() } }
// 6. Verify ops.
steps.append { next in op("verifyText", "{\"text\":\"some intro text\"}") { s in
    check("verifyText passes on visible text", (value(s)["pass"] as? Bool) == true, s)
    op("verifyText", "{\"text\":\"Hidden button\"}") { s2 in
        check("verifyText fails on hidden text and says so", (value(s2)["pass"] as? Bool) == false && s2.contains("not visible"), s2)
        op("verifyElement", "{\"role\":\"checkbox\",\"name\":\"Remember me\",\"state\":\"unchecked\"}") { s3 in
            check("verifyElement checks a state", (value(s3)["pass"] as? Bool) == true, s3)
            op("verifyValue", "{\"locator\":{\"role\":\"combobox\",\"name\":\"Fruit\"},\"value\":\"Banana\"}") { s4 in
                check("verifyValue reads a select by label", (value(s4)["pass"] as? Bool) == true, s4)
                op("verifyValue", "{\"locator\":{\"role\":\"textbox\",\"name\":\"Password\"},\"value\":\"hunter2\"}") { s5 in
                    check("verifyValue never reads a password", s5.contains("never read"), s5)
                    next() } } } } } }
// 7. Resource timing, capture drain, neutering, html scrubbing (unchanged contract).
steps.append { next in op("drainResources", "{}") { s in results["7_resources"] = s; check("resource timing from the isolated world", s.contains("data.json"), s); next() } }
steps.append { next in call("return window.__k_abc123.drain()", [:], .page) { v in let s = v as? String ?? ""; results["7b_capture"] = s; check("capture redacts credentials", !s.contains("Bearer SECRET"), s); next() } }
steps.append { next in op("evaluate", "{\"expression\":\"document.cookie\"}") { s in check("evaluate cannot read cookies", s.contains("not available"), s); next() } }
steps.append { next in op("html", "{}") { s in check("html scrubs password and csrf", !s.contains("hunter2") && !s.contains("CSRFSECRET") && s.contains("Harness headline")); next() } }
steps.append { next in op("readable", "{}") { s in
    results["7c_readable"] = s
    let v = value(s)
    check("readable gives text, headings and links", (v["text"] as? String ?? "").contains("intro text") && "\(v["headings"] ?? "")".contains("Welcome") && "\(v["links"] ?? "")".contains("Home"), s)
    next() } }

// ═══ Part 2: native input (what devmcp/webkit.rs does) ════════════════════
steps.append { next in load("/native.html", next) }
steps.append { next in results["20_state_before"] = appState(); next() }
steps.append { next in op("point", "{\"locator\":{\"role\":\"button\",\"name\":\"Trust me\"}}") { s in
    let v = value(s)
    results["21_point"] = s
    nativeClick(v["x"] as? Double ?? 0, v["y"] as? Double ?? 0)
    after(0.3) {
        call("return trust.join(' ')", [:], .page) { t in
            let tt = "\(t ?? "")"
            results["21_trusted_click"] = tt
            check("a native click is trusted (isTrusted === true) on the target", tt.contains("mousedown:true:trust") && tt.contains("click:true:trust"), tt)
            op("probe", "{}") { p in
                check("the input probe saw the trusted mousedown", (value(p)["trustedMouseDown"] as? Bool) == true, p)
                results["21_state_after"] = appState()
                check("native input did not activate the app or make its window key", !NSApp.isActive && !win.isKeyWindow, appState())
                next() } } } } }
steps.append { next in op("point", "{\"locator\":{\"role\":\"button\",\"name\":\"Covered\"}}") { s in
    results["22_obscured"] = s
    let ob = value(s)["obscuredBy"] as? [String: Any]
    check("a covered target is reported with the covering element", (ob?["role"] as? String) == "dialog" && (ob?["name"] as? String) == "Cookie banner" && (ob?["ref"] as? String) != nil, s)
    next() } }
steps.append { next in call("trust.length = 0; return 1", [:], .page) { _ in
    let text = "Héllo 日本 😀 ñ"
    op("focusField", "{\"locator\":{\"role\":\"textbox\",\"name\":\"Name\"},\"text\":\"\(text)\"}") { s in
        results["23_focus"] = s
        let t0 = up()
        nativeType(text)
        func poll(_ k: Int) {
            op("checkField", "{}") { c in
                if (value(c)["matches"] as? Bool) == true || k > 40 {
                    results["23_type_ms"] = Int((up() - t0) * 1000)
                    check("native typing of non-ASCII text lands exactly", (value(c)["matches"] as? Bool) == true, c)
                    call("return [document.getElementById('name').value, trust.filter(x => x.startsWith('keydown')).slice(0,2).join(' ')]", [:], .page) { v in
                        results["23_value"] = "\(v ?? "")"
                        check("native key events are trusted", "\(v ?? "")".contains("keydown:true:name"), "\(v ?? "")")
                        next() }
                } else { after(0.05) { poll(k + 1) } }
            } }
        poll(0) } } }
steps.append { next in
    // Multi-line: Enter in a textarea is a newline.
    op("focusField", "{\"locator\":{\"role\":\"textbox\",\"name\":\"Notes\"},\"text\":\"a\\nb\"}") { _ in
        nativeKey("a", 0); nativeKey("\r", 36); nativeKey("b", 11)
        after(0.3) { op("checkField", "{}") { c in check("Enter in a textarea is a newline", (value(c)["matches"] as? Bool) == true, c); next() } } } }
steps.append { next in
    // Long text in 64-character chunks.
    let long = String(repeating: "lorem ipsum ", count: 100)
    op("focusField", "{\"locator\":{\"role\":\"textbox\",\"name\":\"Notes\"},\"text\":\"\(long)\"}") { _ in
        let t0 = up()
        var rest = Substring(long)
        while !rest.isEmpty { let chunk = rest.prefix(64); nativeKey(String(chunk), 0); rest = rest.dropFirst(64) }
        func poll(_ k: Int) { op("checkField", "{}") { c in
            if (value(c)["matches"] as? Bool) == true || k > 100 { results["24_chunked_1200_chars_ms"] = Int((up() - t0) * 1000); check("chunked native typing lands exactly", (value(c)["matches"] as? Bool) == true, c); next() } else { after(0.03) { poll(k + 1) } } } }
        poll(0) } }
// A click that navigates: what the page and WebKit look like right after.
steps.append { next in op("info", "{}") { before in
    let doc0 = value(before)["doc"] as? String ?? ""
    op("point", "{\"locator\":{\"role\":\"link\",\"name\":\"Go next\"}}") { s in
        let v = value(s)
        nav.events = []; nav.t0 = up()
        nativeClick(v["x"] as? Double ?? 0, v["y"] as? Double ?? 0)
        // Immediately after the click: the OLD document answers, idle — the
        // state wait_for(networkIdle) used to report as "met".
        op("info", "{}") { i0 in
            results["25a_info_right_after_click"] = i0
            results["25a_isLoading_right_after_click"] = wv.isLoading
            check("right after a navigating click the old document still answers", (value(i0)["doc"] as? String) == doc0, i0)
            var timeline: [String] = []
            func poll(_k: Int) {
                let t = Int((up() - nav.t0) * 1000)
                op("info", "{}") { i in
                    let d = value(i)["doc"] as? String ?? "-"
                    timeline.append("\(t)ms loading=\(wv.isLoading) doc=\(d == doc0 ? "old" : (d == "-" ? "?" : "new")) ready=\(value(i)["readyState"] ?? "-")")
                    if (d != doc0 && d != "-" && !wv.isLoading) || _k > 60 {
                        results["25b_timeline"] = timeline
                        results["25c_nav_events"] = nav.events.map { "\($0.0)@\(Int($0.1))ms" }
                        check("WebKit reports isLoading while the old document is still shown", timeline.contains { $0.contains("loading=true doc=old") }, timeline.joined(separator: " | "))
                        check("the click navigated to a new document", d != doc0 && (value(i)["url"] as? String ?? "").contains("next.html"), i)
                        next()
                    } else { after(0.05) { poll(_k: _k + 1) } }
                } }
            poll(_k: 0) } } } }
// Enter in a search box submits natively.
steps.append { next in load("/native.html", next) }
steps.append { next in op("focusField", "{\"locator\":{\"role\":\"textbox\",\"name\":\"Search\"},\"text\":\"q1\"}") { _ in
    nav.onFinish = { after(0.3) {
        call("return location.href", [:], .page) { v in check("native Enter submits a form", "\(v ?? "")".contains("next.html?q=q1"), "\(v ?? "")"); next() } } }
    nativeType("q1"); nativeKey("\r", 36) } }
// Off-screen view (where hidden panels live).
steps.append { next in load("/native.html", next) }
steps.append { next in wv.setFrameOrigin(NSPoint(x: -100000, y: -100000)); after(0.3) {
    op("point", "{\"locator\":{\"role\":\"button\",\"name\":\"Trust me\"}}") { s in
        let v = value(s)
        nativeClick(v["x"] as? Double ?? 0, v["y"] as? Double ?? 0)
        after(0.3) { call("return trust.join(' ')", [:], .page) { t in
            results["26_offscreen_click"] = "\(t ?? "")"
            check("a native click reaches an off-screen (hidden) view, trusted", "\(t ?? "")".contains("click:true:trust"), "\(t ?? "")")
            wv.setFrameOrigin(NSPoint(x: 0, y: 0))
            next() } } } } }

// ═══ Part 3: snapshot size on an HN-like layout-table page ═════════════════
func sizes(_ tag: String, _ next: @escaping () -> Void) {
    op("snapshot", "{\"compact\":false,\"maxChars\":200000}") { full in
        op("snapshot", "{\"compact\":true,\"maxChars\":200000}") { compact in
            op("snapshot", "{\"interactive\":true,\"compact\":true,\"maxChars\":200000}") { inter in
                let f = value(full)["tree"] as? String ?? "", c = value(compact)["tree"] as? String ?? "", i = value(inter)["tree"] as? String ?? ""
                results[tag + "_chars"] = ["full": f.count, "compact": c.count, "interactive": i.count]
                results[tag + "_compact_head"] = String(c.prefix(900))
                check("\(tag): no layout table/row/cell nodes", !c.contains("- table") && !c.contains("- row") && !c.contains("- cell"), String(c.prefix(400)))
                op("readable", "{}") { r in
                    let v = value(r)
                    results[tag + "_readable"] = ["textChars": (v["text"] as? String ?? "").count, "links": (v["links"] as? [Any])?.count ?? 0, "headings": (v["headings"] as? [Any])?.count ?? 0]
                    next() } } } } }
steps.append { next in load("/hn.html", next) }
steps.append { next in sizes("30_hn_fixture") {
    op("snapshot", "{\"compact\":true,\"maxChars\":200000}") { s in
        let t = value(s)["tree"] as? String ?? ""
        let header = t.components(separatedBy: "\n").prefix(while: { !$0.contains("Story number 1 ") }).joined(separator: "\n")
        results["30_hn_header_chars"] = header.count
        check("the HN header is small (was 2.5 KB of nested table/row/cell)", header.count < 900, header)
        next() } } }
if liveHN {
    steps.append { next in load("https://news.ycombinator.com/", next) }
    steps.append { next in sizes("31_hn_live", next) }
}

// ═══ Part 4: user scripts by marker, late install ═════════════════════════
steps.append { next in load("/page.html", next) }
steps.append { next in
    let keep = ucc.userScripts.filter { !$0.source.hasPrefix("/*astral-devmcp:") }
    ucc.removeAllUserScripts(); keep.forEach { ucc.addUserScript($0) }
    results["40_scripts_after_removal"] = ucc.userScripts.count
    nav.onFinish = { after(0.3, next) }; wv.reload()
}
steps.append { next in call("return [typeof window.__k_abc123, window.__tauriLike]", [:], .page) { v in check("removing ours by marker keeps the others", "\(v ?? "")".contains("undefined") && "\(v ?? "")".contains("1"), "\(v ?? "")"); next() } }
steps.append { next in call(captureJS + "\nreturn typeof window.__k_abc123;", [:], .page) { v in results["41_late_install"] = "\(v ?? "nil")"; next() } }
steps.append { next in op("snapshot", "{}") { s in check("late install: the library works in an already-loaded document", ok(s), s); next() } }

DispatchQueue.main.async { run(0) }
after(120) { log("TIMEOUT"); exit(2) }
app.run()
