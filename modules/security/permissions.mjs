import { departmentAllowed } from './departments.mjs';
import {dataAllowed} from '../data/service.mjs';
import {standardAllowed} from '../knowledge/standard.mjs';
import { id, fail, localDay } from '../core/values.mjs';
import { wikiAllowed } from '../wiki/sources.mjs';
import { structuredAllowed } from '../knowledge/structure.mjs';
// Maintenance staff: they install, connect and diagnose for a company and have no
// part in its business content. The router admits this role to an explicit list
// of interfaces only; the checks here are a second line.
export const OPERATOR_ROLE = 'implementer';
export function createPermissions({ get, guest }) {
  function member(t, u) {
    const m = get(
      'SELECT m.role,t.name FROM members m JOIN tenants t ON t.id=m.tenant WHERE m.tenant=? AND m.user=?',
      t,
      u,
    ) || guest?.memberOf(t, u);
    if (!m) fail(403, '无权访问该企业空间');
    return { ...m, user: u };
  }
  function edit(m) {
    if (!['owner', 'editor'].includes(m.role)) fail(403, '需要管理员或编辑者权限');
  }
  function owner(m) {
    if (m.role !== 'owner') fail(403, '需要企业管理员权限');
  }
  // Technical administration: the company administrator or maintenance staff.
  function operate(m) {
    if (m.role !== 'owner' && m.role !== OPERATOR_ROLE) fail(403, '需要企业管理员或实施维护权限');
  }
  function assistant(t, a) {
    const r = get('SELECT * FROM assistants WHERE id=? AND tenant=? AND deleted=0', a, t);
    if (!r) fail(404, '助手不存在');
    return r;
  }
  function allowed(t, a, d, role, user) {
    if (role === OPERATOR_ROLE) return false;
    if(d.id?.startsWith('standard:'))return standardAllowed(get,t,a,d,role,user);
    if(d.id?.startsWith('database:'))return dataAllowed(get,t,a,d,user);
    if (d.id?.startsWith('structure:')) return structuredAllowed(get,t,a,d,role,user);
    if (d.id?.startsWith('wiki:')) return wikiAllowed(get, t, a, d, role, user);
    const expiry = get(
      'SELECT expires FROM doc_policies WHERE tenant=? AND doc=?',
      t,
      d.id,
    )?.expires;
    const today = localDay();
    if ((expiry && expiry < today) || (d.expires && d.expires < today)) return false;
    const current = get(
      'SELECT access,deleted,version FROM docs WHERE id=? AND tenant=? AND assistant=?',
      d.id,
      t,
      a,
    );
    const origin=get('SELECT body FROM knowledge_origins WHERE tenant=? AND doc=?',t,d.id);
    if(origin&&JSON.parse(origin.body).kind==='sync'&&current?.version!==d.version)return false;
    return (
      !!current &&
      !current.deleted &&
      departmentAllowed(get, t, d.id, role, user) &&
      (role !== 'member' || (current.access === 'all' && d.access !== 'admin'))
    );
  }
  return { member, edit, owner, operate, assistant, allowed };
}
