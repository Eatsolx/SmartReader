// Real macOS WKWebView engine smoke test, independent of Playwright's WebKit.
// Usage: executable http://127.0.0.1:1421 /path/to/generated.pdf /path/to/output.png
// This verifies the browser file path, not Tauri IPC, packaging or OS fullscreen.
import AppKit
import WebKit

// CI/background desktop sessions can mark every window occluded and suspend
// WebKit's frame callbacks. Keep only this test host logically visible; this
// does not change the application or verify real OS window-state transitions.
final class SmokeWindow: NSWindow {
    override var occlusionState: NSWindow.OcclusionState {
        super.occlusionState.union(.visible)
    }
}

final class Smoke: NSObject, WKNavigationDelegate, WKScriptMessageHandler {
    let window: NSWindow
    let webview: WKWebView
    let fixture: String
    let screenshot: String
    var started = false

    init(pdf: String, screenshot: String) throws {
        fixture = try Data(contentsOf: URL(fileURLWithPath: pdf)).base64EncodedString()
        self.screenshot = screenshot
        let config = WKWebViewConfiguration()
        webview = WKWebView(frame: NSRect(x: 0, y: 0, width: 1040, height: 780), configuration: config)
        window = SmokeWindow(contentRect: webview.frame, styleMask: [.titled, .closable, .resizable], backing: .buffered, defer: false)
        super.init()
        webview.configuration.userContentController.add(self, name: "smoke")
        webview.configuration.userContentController.addUserScript(WKUserScript(source: """
        window.addEventListener('error', e => window.webkit.messageHandlers.smoke.postMessage({stage:'page error', error:e.message, source:e.filename}));
        window.addEventListener('unhandledrejection', e => window.webkit.messageHandlers.smoke.postMessage({stage:'page rejection', error:String(e.reason)}));
        """, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        webview.navigationDelegate = self
        window.contentView = webview
        window.title = "SmartReader — WKWebView verification"
        window.center()
        window.makeKeyAndOrderFront(nil)
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        print("WK: navigation finished")
        guard !started else { return }
        started = true
        let script = """
        window.webkit.messageHandlers.smoke.postMessage({stage:'script started'});
        void (async () => {
          const wait = async (check) => {
            const deadline = Date.now() + 15000;
            while (!check()) { if (Date.now() > deadline) throw Error('Timed out: ' + check); await new Promise(r => setTimeout(r, 30)); }
          };
          await wait(() => document.querySelector('input[type=file]'));
          window.webkit.messageHandlers.smoke.postMessage({stage:'file input ready'});
          const input = document.querySelector('input[type=file]');
          const transfer = new DataTransfer();
          transfer.items.add(new File([Uint8Array.from(atob('\(fixture)'), c => c.charCodeAt(0))], 'quiet.pdf', {type:'application/pdf'}));
          input.files = transfer.files;
          input.dispatchEvent(new Event('change', {bubbles:true}));
          window.webkit.messageHandlers.smoke.postMessage({stage:'file dispatched'});
          await wait(() => document.querySelector('canvas.ready') && document.querySelector('.textLayer')?.textContent.includes('Quiet reading.'));
          window.webkit.messageHandlers.smoke.postMessage({stage:'PDF rendered'});
          const toolbar = document.querySelector('.toolbar');
          if (getComputedStyle(toolbar).visibility !== 'hidden') throw Error('Permanent toolbar');
          const text = document.querySelector('.textLayer');
          getSelection().selectAllChildren(text);
          if (!getSelection().toString().includes('Quiet reading.')) throw Error('Missing selectable text');
          getSelection().removeAllRanges();
          const canvas = document.querySelector('canvas.ready');
          const pixels = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
          let ink = 0;
          for (let i=0; i<pixels.length; i+=4) if (pixels[i+3] && pixels[i]<180) ink++;
          if (ink < 100) throw Error('Blank PDF canvas');
          window.dispatchEvent(new KeyboardEvent('keydown', {key:'f',metaKey:true,bubbles:true}));
          await wait(() => document.querySelector('.search-row input'));
          const search = document.querySelector('.search-row input');
          search.value = 'Page 7.';
          search.dispatchEvent(new Event('input', {bubbles:true}));
          await wait(() => document.querySelector('.search-count')?.textContent === '1 / 1 页');
          await wait(() => document.querySelector('[data-page="7"] canvas.ready') && document.querySelector('[data-page="7"] .search-highlights span'));
          await new Promise(r => setTimeout(r, 300));
          const canvases = [...document.querySelectorAll('canvas')].filter(c => c.width > 0).length;
          if (canvases >= 6) throw Error('Unbounded canvases: ' + canvases);
          window.webkit.messageHandlers.smoke.postMessage({ok:true, ink, canvases, text:true, searchPage:7, hiddenToolbar:true, userAgent:navigator.userAgent});
        })().catch(error => window.webkit.messageHandlers.smoke.postMessage({ok:false,error:String(error),alert:document.querySelector('[role=alert]')?.textContent}));
        """
        webview.evaluateJavaScript(script) { _, error in
            print("WK: script submitted")
            if let error = error { print("FAIL: \(error)"); exit(1) }
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + 5) {
            print("WK: visible=\(self.window.isVisible) occlusion=\(self.window.occlusionState.rawValue) hidden=\(self.webview.isHiddenOrHasHiddenAncestor)")
            self.webview.evaluateJavaScript("JSON.stringify({ready:document.readyState,body:document.body.innerHTML.slice(0,1500),agent:navigator.userAgent})") { value, error in
                print("WK: diagnostic \(String(describing: value)) \(String(describing: error))")
            }
        }
    }

    func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) {
        print("WK: navigation started")
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        print("FAIL: navigation \(error)"); exit(1)
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        print("FAIL: web content process terminated"); exit(1)
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        print("WK: message \(message.body)")
        guard let report = message.body as? [String: Any] else { return }
        if report["stage"] != nil { return }
        print(report)
        guard report["ok"] as? Bool == true else { exit(1) }
        webview.takeSnapshot(with: nil) { image, error in
            guard let image = image, let tiff = image.tiffRepresentation,
                  let bitmap = NSBitmapImageRep(data: tiff), let png = bitmap.representation(using: .png, properties: [:]) else {
                print("FAIL: snapshot \(String(describing: error))"); exit(1)
            }
            do { try png.write(to: URL(fileURLWithPath: self.screenshot)) }
            catch { print("FAIL: \(error)"); exit(1) }
            print("PASS: real WKWebView rendering, selection, search, highlight and canvas eviction")
            exit(0)
        }
    }
}

guard CommandLine.arguments.count == 4, let url = URL(string: CommandLine.arguments[1]) else {
    print("Usage: webkit-smoke URL fixture.pdf screenshot.png"); exit(2)
}
let app = NSApplication.shared
app.setActivationPolicy(.regular)
app.finishLaunching()
let activity = ProcessInfo.processInfo.beginActivity(options: [.userInitiated, .latencyCritical], reason: "PDF rendering verification")
let smoke = try Smoke(pdf: CommandLine.arguments[2], screenshot: CommandLine.arguments[3])
smoke.webview.load(URLRequest(url: url))
app.activate(ignoringOtherApps: true)
Timer.scheduledTimer(withTimeInterval: 45, repeats: false) { _ in print("FAIL: WKWebView timeout"); exit(1) }
app.run()
