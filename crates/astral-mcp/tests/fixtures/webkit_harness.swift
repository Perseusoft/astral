// WKWebView harness for js/agent.js and js/capture.js (macOS). Measures what
// devmcp/webkit.rs relies on: isolated-world invisibility to the page,
// PerformanceObserver from the isolated world, click/type reaching page
// listeners, capture drain + redaction, storage neutering, CSP, snapshots of
// off-screen views, and removing user scripts by marker.
//
//   python3 tests/fixtures/server.py 18765 &
//   swiftc -O tests/fixtures/webkit_harness.swift -o /tmp/devmcp-harness
//   /tmp/devmcp-harness js 18765            # prints one JSON object of results

import AppKit
import WebKit

let jsDir = CommandLine.arguments[1]
let port = CommandLine.arguments[2]
let pagePath = CommandLine.arguments.count > 3 ? CommandLine.arguments[3] : "/page.html"
let agentJS = try! String(contentsOfFile: jsDir + "/agent.js", encoding: .utf8)
let captureJS = try! String(contentsOfFile: jsDir + "/capture.js", encoding: .utf8)
    .replacingOccurrences(of: "__ASTRAL_DEVMCP_KEY__", with: "\"__k_abc123\"")
    .replacingOccurrences(of: "__ASTRAL_DEVMCP_CFG__", with: "{\"bodies\":true}")

let world = WKContentWorld.world(name: "astral-devmcp")
var results: [String: Any] = [:]
func log(_ s: String) { FileHandle.standardError.write((s + "\n").data(using: .utf8)!) }

class Nav: NSObject, WKNavigationDelegate {
    var onFinish: (() -> Void)?
    func webView(_ w: WKWebView, didFinish n: WKNavigation!) { let f = onFinish; onFinish = nil; f?() }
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
let wv = WKWebView(frame: NSRect(x: 0, y: 0, width: 900, height: 700), configuration: cfg)
let nav = Nav()
wv.navigationDelegate = nav
win.contentView!.addSubview(wv)
win.orderFront(nil)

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

var steps: [(@escaping () -> Void) -> Void] = []
func run(_ i: Int) {
    if i >= steps.count {
        let data = try! JSONSerialization.data(withJSONObject: results, options: [.prettyPrinted, .sortedKeys])
        print(String(data: data, encoding: .utf8)!)
        exit(0)
    }
    let step = steps[i]; step({ DispatchQueue.main.async { run(i + 1) } })
}
func after(_ s: Double, _ f: @escaping () -> Void) { DispatchQueue.main.asyncAfter(deadline: .now() + s, execute: f) }

steps.append { next in nav.onFinish = { after(0.8, next) }; wv.load(URLRequest(url: URL(string: "http://127.0.0.1:\(port)\(pagePath)")!)) }
// 1. Page cannot see the isolated world's globals.
steps.append { next in call("return [window.pageSeesAgent, typeof globalThis.__astralDev, typeof window.__k_abc123, Object.keys(window).includes('__k_abc123'), window.__tauriLike]", [:], .page) { v in results["1_page_view"] = "\(v ?? "nil")"; next() } }
steps.append { next in call("return [typeof globalThis.__astralDev, typeof window.__k_abc123]", [:], world) { v in results["1b_isolated_view"] = "\(v ?? "nil")"; next() } }
// 2. Snapshot.
steps.append { next in op("snapshot", "{}") { s in results["2_snapshot"] = s; next() } }
// 3. Type into email, react-like tracker.
steps.append { next in op("type", "{\"ref\":\"e7\",\"text\":\"agent@x.com\"}") { s in results["3_type_email"] = s; next() } }
steps.append { next in call("return [document.getElementById('email').value, document.body.dataset.reactChange]", [:], .page) { v in results["3b_after_type_pageview"] = "\(v ?? "nil")"; next() } }
steps.append { next in op("type", "{\"ref\":\"e8\",\"text\":\"x\"}") { s in results["3c_type_password_refused"] = s; next() } }
// 4. Click.
steps.append { next in op("click", "{\"ref\":\"e12\"}") { s in results["4_click"] = s; next() } }
steps.append { next in call("return [document.body.dataset.clicked, document.body.dataset.submitted]", [:], .page) { v in results["4b_clicked"] = "\(v ?? "nil")"; next() } }
// 5. select + submit via type.
steps.append { next in op("select", "{\"ref\":\"e9\",\"values\":[\"Banana\"]}") { s in results["5_select"] = s; next() } }
steps.append { next in op("type", "{\"ref\":\"e7\",\"text\":\"z@x.com\",\"submit\":true}") { s in results["5b_type_submit"] = s; next() } }
steps.append { next in call("return document.body.dataset.submitted", [:], .page) { v in results["5c_submitted"] = "\(v ?? "nil")"; next() } }
// 6. Resource timing from the isolated world.
steps.append { next in op("drainResources", "{}") { s in results["6_resources"] = s; next() } }
// 7. Capture drain from the page world.
steps.append { next in call("return window.__k_abc123.drain()", [:], .page) { v in results["7_capture"] = v as? String ?? "\(v ?? "nil")"; next() } }
// 8. Neutered storage in the isolated world; CSP/eval.
steps.append { next in op("evaluate", "{\"expression\":\"document.cookie\"}") { s in results["8a_cookie"] = s; next() } }
steps.append { next in op("evaluate", "{\"expression\":\"localStorage.length\"}") { s in results["8b_localStorage"] = s; next() } }
steps.append { next in op("evaluate", "{\"expression\":\"document.querySelectorAll('button').length\"}") { s in results["8c_eval_works"] = s; next() } }
steps.append { next in call("return document.cookie", [:], .page) { v in results["8d_page_cookie_unaffected"] = "\(v ?? "nil")"; next() } }
steps.append { next in op("evaluate", "{\"expression\":\"document.getElementsByTagName('iframe')[0].contentDocument.cookie\"}") { s in results["8e_iframe_cookie"] = s; next() } }
// 9. html with scrubbing.
steps.append { next in op("html", "{}") { s in
    results["9_html_has_pw"] = s.contains("hunter2"); results["9_html_has_csrf"] = s.contains("CSRFSECRET"); results["9_html_has_ldjson"] = s.contains("Harness headline"); next() } }
// 10. wait_for.
steps.append { next in op("waitFor", "{\"text\":\"welcome\",\"timeoutMs\":1000}") { s in results["10_wait"] = s; next() } }
// 11. press key.
steps.append { next in op("pressKey", "{\"key\":\"Tab\"}") { s in results["11_key"] = s; next() } }
// 12. Screenshots: on-screen, full page, then moved off-screen.
func snap(_ key: String, full: Bool, _ next: @escaping () -> Void) {
    let c = WKSnapshotConfiguration()
    if full { c.rect = CGRect(x: 0, y: 0, width: wv.bounds.width, height: 2400) }
    wv.takeSnapshot(with: c) { img, err in
        if let img = img, let tiff = img.tiffRepresentation, let rep = NSBitmapImageRep(data: tiff), let png = rep.representation(using: .png, properties: [:]) {
            results[key] = "png \(png.count) bytes \(rep.pixelsWide)x\(rep.pixelsHigh)"
            try? png.write(to: URL(fileURLWithPath: NSTemporaryDirectory() + "/devmcp-\(key).png"))
        } else { results[key] = "ERROR \(String(describing: err))" }
        next()
    }
}
steps.append { next in snap("12a_shot", full: false, next) }
steps.append { next in snap("12b_shot_full", full: true, next) }
steps.append { next in wv.setFrameOrigin(NSPoint(x: -100000, y: -100000)); after(0.3) { snap("12c_shot_offscreen", full: false, next) } }
steps.append { next in op("info", "{}") { s in results["12d_offscreen_js_runs"] = s; next() } }
// 13. Remove our scripts by marker, keep the others; reload and check.
steps.append { next in
    let keep = ucc.userScripts.filter { !$0.source.hasPrefix("/*astral-devmcp:") }
    ucc.removeAllUserScripts(); keep.forEach { ucc.addUserScript($0) }
    results["13a_scripts_after_removal"] = ucc.userScripts.count
    nav.onFinish = { after(0.3, next) }; wv.reload()
}
steps.append { next in call("return [typeof window.__k_abc123, window.__tauriLike]", [:], .page) { v in results["13b_after_reload_page"] = "\(v ?? "nil")"; next() } }
steps.append { next in call("return typeof globalThis.__astralDev", [:], world) { v in results["13c_after_reload_isolated"] = "\(v ?? "nil")"; next() } }
// 14. Eval capture into an already-loaded doc (enable-on-existing path) and check it captures.
steps.append { next in call(captureJS + "\nreturn typeof window.__k_abc123;", [:], .page) { v in results["14a_late_install"] = "\(v ?? "nil")"; next() } }
steps.append { next in call("fetch('/data.json?late=1'); return 1", [:], .page) { _ in after(0.4, next) } }
steps.append { next in call("return window.__k_abc123.drain()", [:], .page) { v in results["14b_late_capture"] = v as? String ?? "nil"; next() } }
steps.append { next in op("drainResources", "{}") { s in results["14c_late_resources_buffered"] = s; next() } }

DispatchQueue.main.async { run(0) }
after(60) { log("TIMEOUT"); exit(2) }
app.run()
