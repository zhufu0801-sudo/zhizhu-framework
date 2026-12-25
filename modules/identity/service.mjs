import { id, now, hash } from '../core/values.mjs';
import crypto from 'node:crypto';
// How long a session may stay unused before it ends. 30 minutes unless the operator sets another length
// (ZHIZHU_SESSION_IDLE_MINUTES); never under 5 minutes and never past the 7 days a session lasts at all.
export const sessionIdle = (minutes) => {
  const n = Number(minutes);
  return Number.isFinite(n) && n > 0 ? Math.min(10080, Math.max(5, Math.round(n))) : 30;
};
export function createIdentityService({ get, run, publicOrigin, sessionIdleMinutes, guest }) {
  const idleMs = sessionIdle(sessionIdleMinutes) * 60000;
  function session(req) {
    const token = (req.headers.cookie || '')
      .split(';')
      .map((x) => x.trim())
      .find((x) => x.startsWith('zz_session='))
      ?.slice(11);
    if (!token) return null;
    const activity=get('SELECT last_seen FROM session_activity WHERE token=?',hash(token));
    if(activity&&Date.now()-activity.last_seen>idleMs){run('DELETE FROM sessions WHERE token=?',hash(token));return null;}
    const federated = get('SELECT * FROM sso_sessions WHERE token=?', hash(token));
    if (
      federated &&
      !get(
        'SELECT s.token FROM sso_sessions s JOIN sso_config c ON c.tenant=s.tenant AND c.enabled=1 AND c.revision=s.revision JOIN sso_bindings b ON b.tenant=s.tenant AND b.subject=s.subject JOIN sessions z ON z.token=s.token AND z.user=b.user JOIN members m ON m.tenant=b.tenant AND m.user=b.user WHERE s.token=?',
        hash(token),
      )
    )
      return null;
    const user = get(
      'SELECT u.id,u.email,u.name FROM sessions s JOIN users u ON s.user=u.id WHERE s.token=? AND s.expires>?',
      hash(token),
      Date.now(),
    );
    // A page asking in the background (live updates of a table, "still open" pings) is not the person doing
    // something: it must not keep the session from ending after 30 minutes without activity.
    const background=req.headers['x-zhizhu-background']==='1';
    if(user&&!background&&(!activity||Date.now()-activity.last_seen>60000))run('INSERT INTO session_activity(token,last_seen,created) VALUES(?,?,?) ON CONFLICT(token) DO UPDATE SET last_seen=excluded.last_seen',hash(token),Date.now(),Date.now());
    // A visitor (guest.mjs) carries the one company they may look at; with the entrance closed there is no session.
    const visiting = user && guest?.visitorOf(user.id);
    if (visiting === null) return null;
    if (visiting) return { ...user, guest: visiting.id };
    return user && federated ? { ...user, ssoTenant: federated.tenant } : user;
  }
  function issue(res, user, seconds = 604800) {
    const token = crypto.randomBytes(32).toString('hex');
    run('DELETE FROM sessions WHERE expires<?', Date.now());
    run('INSERT INTO sessions VALUES(?,?,?)', hash(token), user, Date.now() + seconds * 1000);
    run('INSERT INTO session_activity(token,last_seen,created) VALUES(?,?,?)',hash(token),Date.now(),Date.now());
    res.setHeader(
      'Set-Cookie',
      `zz_session=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${seconds}${publicOrigin ? '; Secure' : ''}`,
    );
    return hash(token);
  }
  return { session, issue };
}
