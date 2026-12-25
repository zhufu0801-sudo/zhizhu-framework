// A minimal WebSocket server for tests (RFC 6455, text frames only), standing in for the
// chat apps' long-connection services. `handler(socket, request)` gets a socket with
// send(object|string), close(), messages (parsed JSON received so far) and next(predicate).
import http from 'node:http';
import crypto from 'node:crypto';

export async function wsServer(t, handler, { onHttp } = {}) {
  const sockets = new Set();
  const server = http.createServer(async (req, res) => {
    if (onHttp) return onHttp(req, res);
    res.writeHead(404); res.end();
  });
  server.on('upgrade', (req, raw) => {
    const accept = crypto.createHash('sha1').update(req.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
    raw.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ' + accept + '\r\n\r\n');
    const waiting = [];
    const socket = {
      request: req,
      messages: [],
      send(value) {
        const payload = Buffer.from(typeof value === 'string' ? value : JSON.stringify(value));
        const head = payload.length < 126 ? Buffer.from([0x81, payload.length])
          : payload.length < 65536 ? Buffer.from([0x81, 126, payload.length >> 8, payload.length & 255])
            : Buffer.concat([Buffer.from([0x81, 127]), (() => { const b = Buffer.alloc(8); b.writeBigUInt64BE(BigInt(payload.length)); return b; })()]);
        raw.write(Buffer.concat([head, payload]));
      },
      close() { try { raw.write(Buffer.from([0x88, 0])); raw.end(); } catch {} },
      // Resolves with the first received message (now or later) that matches.
      next(match = () => true, timeout = 5000) {
        const found = socket.messages.find(match);
        if (found) { socket.messages.splice(socket.messages.indexOf(found), 1); return Promise.resolve(found); }
        return new Promise((resolve, reject) => {
          const timer = setTimeout(() => reject(Error('no matching message in time')), timeout);
          waiting.push({ match, resolve: (value) => { clearTimeout(timer); resolve(value); } });
        });
      },
    };
    sockets.add(socket);
    let buffer = Buffer.alloc(0);
    raw.on('data', (chunk) => {
      buffer = Buffer.concat([buffer, chunk]);
      for (;;) {
        if (buffer.length < 2) return;
        const opcode = buffer[0] & 15;
        let length = buffer[1] & 127, offset = 2;
        if (length === 126) { if (buffer.length < 4) return; length = buffer.readUInt16BE(2); offset = 4; }
        else if (length === 127) { if (buffer.length < 10) return; length = Number(buffer.readBigUInt64BE(2)); offset = 10; }
        const masked = buffer[1] & 128;
        if (buffer.length < offset + (masked ? 4 : 0) + length) return;
        const mask = masked ? buffer.subarray(offset, offset + 4) : null;
        offset += masked ? 4 : 0;
        const payload = Buffer.from(buffer.subarray(offset, offset + length));
        if (mask) for (let i = 0; i < payload.length; i++) payload[i] ^= mask[i % 4];
        buffer = buffer.subarray(offset + length);
        if (opcode === 8) { socket.close(); return; }
        if (opcode === 9) { raw.write(Buffer.concat([Buffer.from([0x8a, payload.length]), payload])); continue; }
        if (opcode !== 1) continue;
        let message;
        try { message = JSON.parse(payload.toString('utf8')); } catch { message = payload.toString('utf8'); }
        const index = waiting.findIndex((w) => w.match(message));
        if (index >= 0) waiting.splice(index, 1)[0].resolve(message);
        else socket.messages.push(message);
      }
    });
    raw.on('close', () => sockets.delete(socket));
    raw.on('error', () => {});
    handler(socket, req);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => new Promise((r) => { for (const s of sockets) s.close(); server.closeAllConnections?.(); server.close(r); }));
  return { port: server.address().port, url: 'ws://127.0.0.1:' + server.address().port, sockets };
}
