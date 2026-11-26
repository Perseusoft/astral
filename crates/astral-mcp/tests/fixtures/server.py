import http.server, sys, json, threading, time, os
class H(http.server.BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def send(self, code, body, ctype, extra=None):
        b = body.encode() if isinstance(body, str) else body
        self.send_response(code)
        self.send_header('Content-Type', ctype)
        self.send_header('Content-Length', str(len(b)))
        for k, v in (extra or {}).items(): self.send_header(k, v)
        self.end_headers(); self.wfile.write(b)
    def do_OPTIONS(self):
        self.send(204, b'', 'text/plain', {'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': '*'})
    def do_GET(self): self.route()
    def do_POST(self): self.route()
    def route(self):
        p = self.path.split('?')[0]
        port = self.server.server_address[1]
        if p in ('/', '/page.html', '/csp.html'):
            html = open(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'page.html')).read().replace('XPORT', str(port + 1))
            extra = {'Set-Cookie': 'sid=SECRETCOOKIE; Path=/'}
            if p == '/csp.html': extra['Content-Security-Policy'] = "script-src 'self' 'unsafe-inline'; connect-src *"
            return self.send(200, html, 'text/html', extra)
        if p in ('/native.html', '/hn.html'):
            return self.send(200, open(os.path.join(os.path.dirname(os.path.abspath(__file__)), p[1:])).read(), 'text/html')
        if p == '/next.html':
            # Slow enough that a navigation is visibly in flight after the click.
            time.sleep(0.4)
            return self.send(200, '<!doctype html><title>Next</title><h1>Next page</h1><p id=q></p><script>document.getElementById("q").textContent = location.search; setTimeout(() => fetch("/data.json?late=next"), 50);</script>', 'text/html')
        # Error Inbox fixture: a "minified" script with a source map back to
        # src/checkout.ts (every column of line 1 maps to line 3, col 3).
        if p == '/errors.html':
            return self.send(200, ERRORS_HTML, 'text/html')
        if p == '/errors.min.js':
            return self.send(200, 'function pay(o){return o.total.amount}window.payNow=function(){pay({})};\n//# sourceMappingURL=errors.min.js.map\n', 'application/javascript')
        if p == '/errors.min.js.map':
            return self.send(200, json.dumps({'version': 3, 'file': 'errors.min.js', 'sources': ['src/checkout.ts'],
                'sourcesContent': ['// checkout\nexport function pay(order: Order) {\n  return order.total.amount;\n}\n'], 'names': [], 'mappings': 'AAEE'}), 'application/json')
        if p == '/api/fail':
            n = int(self.headers.get('Content-Length') or 0)
            if n: self.rfile.read(n)
            return self.send(500, json.dumps({'error': 'card declined', 'token': 'tok_live_SECRET'}), 'application/json', {'Server-Timing': 'db;dur=12.5;desc="charge"'})
        if p == '/api/auth-ok':
            return self.send(200, '{"user":"u"}', 'application/json')
        if p == '/api/auth-denied':
            return self.send(401, '{"error":"expired"}', 'application/json')
        if p == '/api/slow':
            time.sleep(0.6)
            return self.send(200, '{"ok":true}', 'application/json')
        if p == '/frame.html':
            return self.send(200, '<button id=fb>Inner button</button>', 'text/html')
        if p == '/data.json':
            n = int(self.headers.get('Content-Length') or 0)
            if n: self.rfile.read(n)
            time.sleep(0.05)
            return self.send(200, json.dumps({'hello': 'world', 'items': [1, 2, 3]}), 'application/json', {'X-Api-Key': 'leak', 'Set-Cookie': 'a=b'})
        if p == '/x.json':
            return self.send(200, '{"cross":true}', 'application/json', {'Access-Control-Allow-Origin': '*'})
        if p == '/img.png':
            return self.send(200, b'\x89PNG\r\n\x1a\n' + b'0' * 100, 'image/png')
        self.send(404, 'nope', 'text/plain')
ERRORS_HTML = """<!doctype html><title>Errors</title>
<script src="/errors.min.js"></script>
<button id=pay onclick="fetch('/api/fail',{method:'POST',headers:{Authorization:'Bearer SECRET'}}).then(function(){setTimeout(payNow)})">Pagar</button>
<button id=slow onclick="fetch('/api/slow')">Buscar (lento)</button>
<button id=img onclick="var i=new Image();i.src='/missing.png';document.body.appendChild(i)">Imagen rota</button>
<button id=rej onclick="Promise.reject(new Error('boom-rejection-inbox'))">Promesa rechazada</button>
<button id=con onclick="console.error('order 1234 failed')">Error en consola</button>
"""
for port in (int(sys.argv[1]), int(sys.argv[1]) + 1):
    s = http.server.ThreadingHTTPServer(('127.0.0.1', port), H)
    threading.Thread(target=s.serve_forever, daemon=True).start()
print('ready', flush=True)
threading.Event().wait()
