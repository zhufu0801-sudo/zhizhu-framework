import {departmentAllowed} from '../security/departments.mjs';
import { hash, localDay } from '../core/values.mjs';
export const sourceStamp = (d) => ({
  id: d.id,
  name: d.name,
  version: d.version,
  access: d.access,
  expires: d.expires || '',
  digest: hash(d.text),
});
export function validDependencies(get, t, aid, deps, role, user) {
  if (!Array.isArray(deps) || !deps.length || deps.length > 12) return false;
  const today = localDay();
  return deps.every((d) => {
    if (typeof d.id !== 'string' || d.id.startsWith('wiki:')) return false;
    const current = get(
      "SELECT d.*,COALESCE(p.expires,'') expires FROM docs d LEFT JOIN doc_policies p ON p.tenant=d.tenant AND p.doc=d.id WHERE d.id=? AND d.tenant=? AND d.assistant=? AND d.deleted=0",
      d.id,
      t,
      aid,
    );
    return (
      !!current &&
      current.version === d.version &&
      hash(current.text) === d.digest &&
      current.access === d.access &&
      current.expires === d.expires &&
      (!current.expires || current.expires >= today) &&
      (role !== 'member' || d.access === 'all') && departmentAllowed(get,t,d.id,role,user)
    );
  });
}
export function wikiAllowed(get, t, aid, d, role, user) {
  const pid = d.id.slice(5),
    page = get(
      'SELECT published,archived FROM wiki_pages WHERE id=? AND tenant=? AND assistant=?',
      pid,
      t,
      aid,
    );
  if (!page || page.archived || page.published !== d.version) return false;
  const version = get(
    'SELECT snapshot FROM wiki_versions WHERE page=? AND tenant=? AND assistant=? AND version=?',
    pid,
    t,
    aid,
    d.version,
  );
  if (!version) return false;
  const snap = JSON.parse(version.snapshot);
  return (
    (role !== 'member' || snap.access === 'all') && validDependencies(get, t, aid, snap.deps, role, user)
  );
}
export function wikiDocuments({ get, all }, t, aid) {
  return all(
    'SELECT v.snapshot FROM wiki_pages p JOIN wiki_versions v ON v.page=p.id AND v.version=p.published WHERE p.tenant=? AND p.assistant=? AND p.archived=0',
    t,
    aid,
  )
    .map((v) => JSON.parse(v.snapshot))
    .filter((d) => wikiAllowed(get, t, aid, d, 'owner'));
}
