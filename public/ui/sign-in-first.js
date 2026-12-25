// Somebody opens a page of 知筑 without being signed in (an old tab, a link in a mail): the sign-in form, and then
// the very page they wanted. The place is kept in this tab only, for half an hour.
const KEY = 'zz_next', KEEP_MS = 30 * 60000;
// Only a page of this site: a path, never another address.
export const safePath = (path) => (typeof path === 'string' && /^\/(?![/\\])[^\s\\]{0,500}$/.test(path) ? path : '');

export function signInFirst(path = location.pathname + location.search + location.hash) {
  try { if (safePath(path)) sessionStorage.setItem(KEY, JSON.stringify({ path, at: Date.now() })); } catch { /* signed in, but on the start page */ }
  location.replace(sessionStorage.getItem('zz_guest') ? '/guest' : '/');
}
// The page kept above, if it is recent.
export function waitingPage(now = Date.now(), store = sessionStorage) {
  try { const v = JSON.parse(store.getItem(KEY) || 'null'); return v && now - v.at < KEEP_MS ? safePath(v.path) : ''; } catch { return ''; }
}
export const forgetPage = () => { try { sessionStorage.removeItem(KEY); } catch { /* nothing kept */ } };
