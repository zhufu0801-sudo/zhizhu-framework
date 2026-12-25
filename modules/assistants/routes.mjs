import { parseRequirements } from '../onboarding/requirements.mjs';
import { id, now, fail } from '../core/values.mjs';
import { transaction } from '../storage/sqlite.mjs';
import { configBody } from '../assistants/config.mjs';
import { instantiateTemplate } from '../templates/catalog.mjs';
export function createAssistantRoutes({
  db,
  get,
  all,
  run,
  audit,
  edit,
  assistant,
  snapshot,
  children,
  canary,
}) {
  return async function (request) {
    const { t, m, u, p, method, body } = request;
    const aid = p[4];
    if (!aid) {
      if (method === 'GET')
        return all(
          'SELECT id,name,config,revision,release FROM assistants WHERE tenant=? AND deleted=0',
          t,
        )
          .filter((a) => m.role !== 'member' || a.release)
          .map((a) => ({
            id: a.id,
            name: a.name,
            revision: a.revision,
            published: !!a.release,
            config: m.role === 'member' ? undefined : JSON.parse(a.config),
          }));
      if (method === 'POST') {
        edit(m);
        const instance = body.requirementPackage
          ? parseRequirements(body.requirementPackage)
          : body.templateId
            ? instantiateTemplate(
                body.templateId,
                body.startingMode,
                body.contentLanguage || 'zh-CN',
              )
            : null;
        // New assistants read knowledge the automatic way unless told otherwise; existing ones keep theirs.
        const c = configBody({
            knowledgeMode: 'auto',
            ...(instance
              ? { ...instance.config, ...(body.name ? { name: body.name } : {}) }
              : { ...body, template: undefined, requirements: undefined }),
          }),
          aid = id();
        transaction(db, () => {
          run(
            'INSERT INTO assistants(id,tenant,name,config) VALUES(?,?,?,?)',
            aid,
            t,
            c.name,
            JSON.stringify(c),
          );
          for (const d of instance?.docs || [])
            run(
              'INSERT INTO docs VALUES(?,?,?,?,?,?,?,?,0,?)',
              id(),
              t,
              aid,
              d.name,
              d.category,
              d.access,
              d.text,
              1,
              now(),
            );
          for (const test of instance?.tests || [])
            run('INSERT INTO tests VALUES(?,?,?,?,?)', id(), t, aid, test.question, test.expected);
          audit(t, u.id, '创建助手「' + c.name + '」');
        });
        return { id: aid };
      }
    }
    const a = assistant(t, aid),
      sub = p[5];
    if (!sub) {
      if (method === 'GET') {
        if (m.role === 'member') {
          if (!a.release) fail(404, '助手尚未发布');
          // E6: a person in a trial sees the trial version's settings and number.
          const own = canary?.view(t, a, u.id) || a;
          if (own !== a) { const r2 = get('SELECT snapshot,version FROM releases WHERE id=? AND tenant=?', own.release, t); const { requirements: _r, ...cfg } = JSON.parse(r2.snapshot).config; return { id: a.id, config: cfg, releaseVersion: r2.version }; }
          const r = get(
            'SELECT snapshot,version FROM releases WHERE id=? AND tenant=?',
            a.release,
            t,
          );
          const { requirements, ...publicConfig } = JSON.parse(r.snapshot).config;
          return { id: a.id, config: publicConfig, releaseVersion: r.version };
        }
        const draft = snapshot(t, a),
          live = a.release
            ? get(
                'SELECT id,version,snapshot,created,note FROM releases WHERE id=? AND tenant=?',
                a.release,
                t,
              )
            : null;
        return {
          id: a.id,
          ...draft,
          release: live ? { ...live, snapshot: JSON.parse(live.snapshot) } : null,
        };
      }
      if (method === 'PUT') {
        edit(m);
        if (body.revision !== a.revision) fail(409, '配置已被其他人更新，请刷新后编辑');
        const previous = JSON.parse(a.config);
        const c = configBody({
          ...previous,
          ...body,
          template: previous.template,
          requirements: previous.requirements,
        });
        run(
          'UPDATE assistants SET name=?,config=?,revision=revision+1 WHERE id=? AND tenant=?',
          c.name,
          JSON.stringify(c),
          aid,
          t,
        );
        audit(t, u.id, '更新助手配置「' + c.name + '」');
        return { ok: true };
      }
      if (method === 'DELETE') {
        edit(m);
        run('UPDATE assistants SET deleted=1 WHERE id=? AND tenant=?', aid, t);
        audit(t, u.id, '归档助手「' + a.name + '」');
        return { ok: true };
      }
    }
    const handler = children.get(sub);
    if (handler) {
      const result = await handler({ ...request, aid, a, sub });
      if (result !== undefined) return result;
    }
    fail(404, '接口不存在');
  };
}
