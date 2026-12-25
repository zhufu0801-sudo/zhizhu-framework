// D5: the Wiki checked by itself once a week (Monday from 8:00, server time). The same deterministic checks as the
// "检查" button (lint.mjs: missing or stale sources, broken citations, duplicate titles); no model is used.
// Problems found go to the company's administrators and editors as one notice per assistant; a week with no
// errors sends nothing. The result of each week is kept, so a page can show when it last ran.
//   GET /api/workspaces/<t>/wiki-weekly   the last runs (administrators and editors)
import { lintWiki } from './lint.mjs';
import { validDependencies } from './sources.mjs';
import { weekKey } from '../start/effect.mjs';
import { fail } from '../core/values.mjs';

export function createWikiWeekly(context, { intervalMs = 3600000 } = {}) {
  const { db, get, all, run } = context;
  db.exec('CREATE TABLE IF NOT EXISTS wiki_lint_weeks(tenant TEXT NOT NULL,assistant TEXT NOT NULL,week TEXT NOT NULL,pages INTEGER NOT NULL,errors INTEGER NOT NULL,warnings INTEGER NOT NULL,at TEXT NOT NULL,PRIMARY KEY(tenant,assistant,week))');
  // One assistant's check now. Returns the result written down.
  function checkOne(t, aid, week = weekKey()) {
    const pages = all('SELECT id,title,body,deps,revision FROM wiki_pages WHERE tenant=? AND assistant=? AND archived=0 ORDER BY id', t, aid);
    if (!pages.length) return null;
    const r = lintWiki(pages, (deps) => validDependencies(get, t, aid, deps, 'owner'));
    const issues = r.pages.flatMap((p) => p.issues.map((i) => ({ ...i, title: p.title })));
    const errors = issues.filter((i) => i.severity === 'error'), warnings = issues.length - errors.length;
    run('INSERT INTO wiki_lint_weeks VALUES(?,?,?,?,?,?,?) ON CONFLICT(tenant,assistant,week) DO UPDATE SET pages=excluded.pages,errors=excluded.errors,warnings=excluded.warnings,at=excluded.at', t, aid, week, pages.length, errors.length, warnings, new Date().toISOString());
    if (errors.length) {
      const name = get('SELECT name FROM assistants WHERE id=?', aid)?.name || '';
      const people = all("SELECT user FROM members WHERE tenant=? AND role IN ('owner','editor')", t).map((x) => x.user);
      const CODE = {
        'zh-CN': { missing_sources: '没有来源', stale_sources: '来源已变化', missing_citations: '没有引用编号', invalid_citations: '引用编号无效' },
        ja: { missing_sources: '出典がありません', stale_sources: '出典が変更されました', missing_citations: '引用番号がありません', invalid_citations: '引用番号が正しくありません' },
        en: { missing_sources: 'no sources', stale_sources: 'sources changed', missing_citations: 'no citation numbers', invalid_citations: 'invalid citation numbers' },
      };
      const body = Object.fromEntries(Object.keys(CODE).map((l) => [l, [...new Set(errors.map((e) => (l === 'en' ? ' + e.title + : ' : '《' + e.title + '》') + (CODE[l][e.code] || e.code)))].slice(0, 8).join(l === 'en' ? '; ' : '；')]));
      try { context.notifications.notify(t, people, { kind: 'alert', matter: 'wiki-week:' + aid, title: { 'zh-CN': 'Wiki 每周检查：' + name + ' 有 ' + errors.length + ' 个问题', ja: 'Wiki の週次チェック：' + name + ' に問題が ' + errors.length + ' 件あります', en: 'Weekly Wiki check: ' + name + ' has ' + errors.length + ' problem(s)' }, body, link: '/wiki' }); } catch { /* best effort */ }
    }
    return { pages: pages.length, errors: errors.length, warnings };
  }
  // Monday from 8:00, once a week for every assistant that has a Wiki.
  function tick(date = new Date()) {
    if (date.getDay() !== 1 || date.getHours() < 8) return 0;
    const week = weekKey(date);
    let n = 0;
    for (const x of all('SELECT DISTINCT tenant,assistant FROM wiki_pages WHERE archived=0'))
      if (!get('SELECT 1 FROM wiki_lint_weeks WHERE tenant=? AND assistant=? AND week=?', x.tenant, x.assistant, week)) { checkOne(x.tenant, x.assistant, week); n++; }
    return n;
  }
  const timer = setInterval(() => { try { tick(); } catch (error) { console.error(JSON.stringify({ event: 'wiki_weekly_failed', error: String(error?.message || error).slice(0, 200) })); } }, intervalMs);
  timer.unref?.();
  async function routes({ t, m, method }) {
    if (!['owner', 'editor'].includes(m.role)) fail(403, '需要管理员或编辑者权限');
    // "Check now": every assistant of this company, recorded as this week's run.
    if (method === 'POST') {
      const runs = all('SELECT DISTINCT assistant FROM wiki_pages WHERE tenant=? AND archived=0', t).map((x) => checkOne(t, x.assistant)).filter(Boolean);
      return { checked: runs.length, errors: runs.reduce((n, r) => n + r.errors, 0) };
    }
    if (method === 'GET') return { runs: all('SELECT w.*,a.name FROM wiki_lint_weeks w LEFT JOIN assistants a ON a.id=w.assistant WHERE w.tenant=? ORDER BY w.week DESC,a.name LIMIT 30', t).map((r) => ({ week: r.week, assistant: r.name || '', pages: r.pages, errors: r.errors, warnings: r.warnings, at: r.at })) };
    return undefined;
  }
  return { tick, checkOne, routes, close: () => clearInterval(timer) };
}
