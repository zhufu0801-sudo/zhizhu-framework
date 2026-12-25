import net from 'node:net';

function normalize(value) {
  if (typeof value !== 'string' || !net.isIP(value.trim())) return null;
  const ip = value.trim().toLowerCase();
  if (net.isIP(ip) === 4) return ip;
  const canonical = new URL('http://[' + ip + ']').hostname.slice(1, -1);
  const mapped = /^::ffff:([a-f0-9]+):([a-f0-9]+)$/.exec(canonical);
  if (!mapped) return canonical;
  const a = parseInt(mapped[1], 16), b = parseInt(mapped[2], 16);
  return [a >> 8, a & 255, b >> 8, b & 255].join('.');
}

// Trust only configured proxy peers. Walk right-to-left; never trust a client-supplied prefix.
export function createClientAddress(trustedProxies = []) {
  if (!Array.isArray(trustedProxies) || trustedProxies.some(ip => !normalize(ip)))
    throw Error('可信代理必须是明确的IP地址列表');
  const trusted = new Set(trustedProxies.map(normalize));
  return req => {
    const peer = normalize(req.socket.remoteAddress) || 'unknown';
    const header = req.headers['x-forwarded-for'];
    if (!trusted.has(peer) || typeof header !== 'string' || header.length > 2048) return peer;
    const chain = header.split(',').map(normalize);
    if (!chain.length || chain.length > 16 || chain.some(ip => !ip)) return peer;
    let address = peer;
    for (let i = chain.length - 1; i >= 0 && trusted.has(address); i--) address = chain[i];
    return address;
  };
}
