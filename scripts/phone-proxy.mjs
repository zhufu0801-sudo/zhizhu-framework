// A small relay between a Cloudflare quick tunnel and 知筑, so a phone can use 知筑 through the tunnel's
// https://….trycloudflare.com address while 知筑 itself stays as it is (loopback only, no restart).
//
// 知筑 accepts requests only for its own local address, and writes (POST/PUT/DELETE) only when the browser's
// Origin header is that same address. Through the tunnel the browser is on https://<name>.trycloudflare.com,
// so this relay presents each request to 知筑 as the local address:
//   - only requests for a *.trycloudflare.com name are relayed (anything else gets 421);
//   - Host becomes 127.0.0.1:<port>;
//   - Origin is rewritten only when it is the tunnel's own address (same site). A page on any other site keeps
//     its own Origin, which 知筑 still refuses, so the protection against cross-site writes is unchanged;
//   - a redirect to the local address is turned back into the tunnel address.
// Bodies are piped both ways unchanged, so streamed answers pass through as they come.
import http from 'node:http';

export function startPhoneProxy({ target = 4321, port = 4460, log = () => {} } = {}) {
  const local = 'http://127.0.0.1:' + target;
  const server = http.createServer((req, res) => {
    const host = String(req.headers.host || '').toLowerCase();
    if (!/^[a-z0-9-]+\.trycloudflare\.com$/.test(host)) {
      res.writeHead(421, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('misdirected request');
    }
    const site = 'https://' + host;
    const headers = { ...req.headers, host: '127.0.0.1:' + target };
    if (headers.origin === site) headers.origin = local;
    if (typeof headers.referer === 'string' && headers.referer.startsWith(site + '/')) headers.referer = local + headers.referer.slice(site.length);
    const up = http.request({ host: '127.0.0.1', port: target, method: req.method, path: req.url, headers }, (answer) => {
      const out = { ...answer.headers };
      if (typeof out.location === 'string' && out.location.startsWith(local)) out.location = site + out.location.slice(local.length);
      res.writeHead(answer.statusCode, out);
      answer.pipe(res);
    });
    up.on('error', () => {
      if (!res.headersSent) res.writeHead(502, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('知筑没有响应，请确认电脑上的知筑正在运行');
    });
    req.pipe(up);
    log(req.method + ' ' + req.url.split('?')[0]);
  });
  server.listen(port, '127.0.0.1');
  return server;
}

if (process.argv[1] && import.meta.filename === process.argv[1]) {
  const [target, port] = [Number(process.argv[2] || 4321), Number(process.argv[3] || 4460)];
  startPhoneProxy({ target, port });
  console.log('relay 127.0.0.1:' + port + ' -> 127.0.0.1:' + target);
}
