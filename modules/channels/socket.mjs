// A long-lived WebSocket to a chat app (企业微信, 钉钉): reconnects after a failure with growing
// pauses, and stops for good when told to. Uses the WebSocket built into Node.js 22+.
//
//   const link = keepOpen({ name, open: async () => url, onOpen(socket), onMessage(text, socket), onClose() })
//   link.state()   { connected, message }      link.stop()
// `open` returns the address to connect to (fetching a ticket first if the app needs one).
export function keepOpen({ name, open, onOpen, onMessage, onClose, maxPauseMs = 60000, WebSocketImpl = globalThis.WebSocket }) {
  let socket = null,
    stopped = false,
    attempt = 0,
    timer = null,
    connected = false,
    lastFailure = '',
    message = '正在连接';
  const log = (event, detail) => console.error(JSON.stringify({ event: 'channel_' + event, channel: name, ...(detail ? { detail: String(detail).slice(0, 300) } : {}) }));

  function retry(reason) {
    connected = false;
    if (stopped) return;
    reason = reason || lastFailure;
    message = reason ? '连接中断，正在重试：' + String(reason).slice(0, 120) : '连接中断，正在重试';
    const pause = Math.min(maxPauseMs, 1000 * 2 ** Math.min(attempt++, 6));
    clearTimeout(timer);
    timer = setTimeout(connect, pause);
    timer.unref?.();
  }
  async function connect() {
    if (stopped) return;
    let url;
    try { url = await open(); }
    catch (error) { log('open_failed', error?.message); return retry(error?.message); }
    if (stopped) return;
    let ws;
    try { ws = new WebSocketImpl(url); }
    catch (error) { log('open_failed', error?.message); return retry(error?.message); }
    socket = ws;
    ws.addEventListener('open', () => {
      if (stopped) return ws.close();
      message = '已连上，正在验证凭据';
      Promise.resolve().then(() => onOpen?.(ws)).catch((error) => { log('handshake_failed', error?.message); ws.close(); });
    });
    ws.addEventListener('message', (event) => {
      const text = typeof event.data === 'string' ? event.data : Buffer.from(event.data).toString('utf8');
      Promise.resolve().then(() => onMessage(text, ws)).catch((error) => log('message_failed', error?.message));
    });
    ws.addEventListener('close', () => {
      if (socket !== ws) return;
      socket = null;
      onClose?.();
      retry();
    });
    ws.addEventListener('error', () => {});
  }
  connect();
  return {
    state: () => ({ connected, message }),
    // A frame on the current connection; false when there is none.
    send(text) {
      if (!socket || socket.readyState !== 1) return false;
      socket.send(text);
      return true;
    },
    // Marks the connection as working (after the app accepted the credentials) and resets the pauses.
    ready(note = '已连接') { attempt = 0; connected = true; lastFailure = ''; message = note; },
    fail(reason) { lastFailure = String(reason).slice(0, 200); message = lastFailure; connected = false; },
    stop() {
      stopped = true;
      connected = false;
      message = '未连接';
      clearTimeout(timer);
      try { socket?.close(); } catch {}
      socket = null;
    },
  };
}
