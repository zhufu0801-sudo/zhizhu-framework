// F2 效果报告 + F3 上线前后对比.
//
// F2: the company says what one question used to cost (minutes a person spent finding the answer); the results page
// then estimates the time saved, lists the questions the assistants could not answer, and, if asked, sends the
// administrators a short report every Monday morning.
//
//   估算节省 = 答上了且没被标有问题的员工提问 × 以前每个问题花的分钟数 ÷ 60
//
// F3: before going live the administrator keeps the current acceptance results of an assistant as its baseline
// ("上线前"); afterwards the page compares the latest finished run with it, question by question: fixed, broken,
// still failing, new. The questions themselves can come from the business experts in an Excel file (evaluation).
import { fail, str, now } from '../core/values.mjs';

const KINDS = ['knowledge', 'agent'];
const round1 = (n) => Math.round(n * 10) / 10;

export function installEffectSchema(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS effect_settings(tenant TEXT PRIMARY KEY,minutes REAL,note TEXT NOT NULL DEFAULT '',weekly INTEGER NOT NULL DEFAULT 0,last_week TEXT NOT NULL DEFAULT '',updated TEXT NOT NULL,updated_by TEXT NOT NULL DEFAULT '');
    CREATE TABLE IF NOT EXISTS effect_baselines(tenant TEXT NOT NULL,assistant TEXT NOT NULL,kind TEXT NOT NULL,run TEXT NOT NULL,passed INTEGER NOT NULL,total INTEGER NOT NULL,results TEXT NOT NULL,recorded TEXT NOT NULL,recorded_by TEXT NOT NULL,PRIMARY KEY(tenant,assistant,kind));`);
}

// The local ISO week of a date ("2026-W51"), so the Monday report goes out once a week.
export function weekKey(date = new Date()) {
  const d = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  const day = (d.getDay() + 6) % 7;
  d.setDate(d.getDate() - day + 3);
  const first = new Date(d.getFullYear(), 0, 4);
  const week = 1 + Math.round(((d - first) / 86400000 - 3 + ((first.getDay() + 6) % 7)) / 7);
  return d.getFullYear() + '-W' + String(week).padStart(2, '0');
}

export function createEffect(context) {
  const { db, get, all, run, audit } = context;
  installEffectSchema(db);

  function settings(t) {
    const row = get('SELECT * FROM effect_settings WHERE tenant=?', t);
    return { minutes: row?.minutes ?? null, note: row?.note || '', weekly: !!row?.weekly, updated: row?.updated || null, updatedBy: row?.updated_by || '' };
  }
  function saveSettings(t, u, b) {
    let minutes = null;
    if (b.minutes !== null && b.minutes !== undefined && b.minutes !== '') {
      minutes = Number(b.minutes);
      if (!Number.isFinite(minutes) || minutes < 0.5 || minutes > 480) fail(400, '以前每个问题花的时间请填 0.5–480 分钟');
      minutes = round1(minutes);
    }
    const note = str(b.note ?? '', 200, false), weekly = b.weekly === true ? 1 : 0;
    run(`INSERT INTO effect_settings(tenant,minutes,note,weekly,updated,updated_by) VALUES(?,?,?,?,?,?)
      ON CONFLICT(tenant) DO UPDATE SET minutes=excluded.minutes,note=excluded.note,weekly=excluded.weekly,updated=excluded.updated,updated_by=excluded.updated_by`, t, minutes, note, weekly, now(), u.name || '');
    audit(t, u.id, '设置效果基线：' + (minutes === null ? '未填时间' : '每个问题 ' + minutes + ' 分钟') + (weekly ? '；每周一发送效果报告' : ''));
    return settings(t);
  }
  // Time saved, from what insights() counted. Questions not answered or marked wrong save nothing.
  function saved(t, answeredWell) {
    const s = settings(t);
    return { ...s, answeredWell, savedHours: s.minutes === null ? null : round1((answeredWell * s.minutes) / 60) };
  }

  // ---- F3: the latest finished acceptance run of each kind, and the baseline kept from before ----
  function latest(t, aid, kind) {
    if (kind === 'knowledge') {
      const row = get("SELECT * FROM acceptance_runs WHERE tenant=? AND assistant=? AND state IN ('passed','failed') ORDER BY seq DESC LIMIT 1", t, aid);
      if (!row) return null;
      const questions = new Map(all('SELECT id,question FROM tests WHERE tenant=? AND assistant=?', t, aid).map((x) => [x.id, x.question]));
      let results = [];
      try { results = JSON.parse(row.results || '[]'); } catch {}
      return { run: 'k' + row.seq, at: row.finished || row.created, passed: row.passed, total: row.total, results: results.map((r) => ({ test: r.test, question: questions.get(r.test) || '', pass: !!r.pass })) };
    }
    const row = get("SELECT * FROM agent_evaluations WHERE tenant=? AND assistant=? AND state='done' ORDER BY created DESC LIMIT 1", t, aid);
    if (!row) return null;
    let results = [];
    try { results = JSON.parse(row.results || '[]'); } catch {}
    return { run: 'a' + row.id, at: row.finished || row.created, passed: row.passed, total: row.total, results: results.map((r) => ({ test: r.id, question: r.question || '', pass: !!r.passed })) };
  }
  function keepBaseline(t, u, aid, kind) {
    if (!KINDS.includes(kind)) fail(400, '验收类型无效');
    const a = get('SELECT id,name FROM assistants WHERE id=? AND tenant=? AND deleted=0', aid, t) || fail(404, '助手不存在');
    const now_ = latest(t, aid, kind) || fail(409, '这个助手还没有跑完的验收：请先运行一次验收，再记为上线前的基线');
    run(`INSERT INTO effect_baselines VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(tenant,assistant,kind) DO UPDATE SET run=excluded.run,passed=excluded.passed,total=excluded.total,results=excluded.results,recorded=excluded.recorded,recorded_by=excluded.recorded_by`,
      t, aid, kind, now_.run, now_.passed, now_.total, JSON.stringify(now_.results), now(), u.name || '');
    audit(t, u.id, '记录上线前基线：' + a.name + '（' + (kind === 'knowledge' ? '资料问答' : '查数据') + '验收 ' + now_.passed + '/' + now_.total + '）');
    return compare(t).find((c) => c.assistant === aid && c.kind === kind);
  }
  function dropBaseline(t, u, aid, kind) {
    const row = get('SELECT 1 FROM effect_baselines WHERE tenant=? AND assistant=? AND kind=?', t, aid, kind) || fail(404, '没有这条基线');
    run('DELETE FROM effect_baselines WHERE tenant=? AND assistant=? AND kind=?', t, aid, kind);
    audit(t, u.id, '删除上线前基线（' + kind + '）');
    return { deleted: !!row };
  }
  // Question by question. A test is matched by its id, so rewording a question keeps it the same question.
  function compare(t) {
    const out = [];
    for (const a of all('SELECT id,name FROM assistants WHERE tenant=? AND deleted=0 ORDER BY name', t))
      for (const kind of KINDS) {
        const base = get('SELECT * FROM effect_baselines WHERE tenant=? AND assistant=? AND kind=?', t, a.id, kind), now_ = latest(t, a.id, kind);
        if (!base && !now_) continue;
        const before = new Map(base ? JSON.parse(base.results).map((r) => [r.test, r]) : []);
        const item = {
          assistant: a.id, name: a.name, kind,
          baseline: base ? { passed: base.passed, total: base.total, recorded: base.recorded, by: base.recorded_by, same: base.run === now_?.run } : null,
          latest: now_ ? { passed: now_.passed, total: now_.total, at: now_.at } : null,
          fixed: [], broken: [], stillFailing: [], added: [], removed: [],
        };
        if (base && now_) {
          for (const r of now_.results) {
            const b = before.get(r.test);
            if (!b) item.added.push({ question: r.question, pass: r.pass });
            else if (!b.pass && r.pass) item.fixed.push(r.question);
            else if (b.pass && !r.pass) item.broken.push(r.question);
            else if (!b.pass && !r.pass) item.stillFailing.push(r.question);
            before.delete(r.test);
          }
          item.removed = [...before.values()].map((r) => r.question);
        }
        out.push(item);
      }
    return out;
  }

  // ---- the Monday report ----
  // `summary(t)` is the results page's own count for the last 7 days, so the report and the page agree.
  function weeklyTick(summary, at = new Date()) {
    if (at.getDay() !== 1 || at.getHours() < 8) return 0;
    const key = weekKey(at);
    let sent = 0;
    for (const row of all("SELECT tenant FROM effect_settings WHERE weekly=1 AND last_week<>?", key)) {
      try {
        const s = summary(row.tenant);
        const owners = all("SELECT user FROM members WHERE tenant=? AND role='owner'", row.tenant).map((x) => x.user);
        const wrong = s.quality.feedback['有误'] || 0, gaps = s.quality.gaps.slice(0, 3).map((g) => '“' + g.question.slice(0, 30) + '”×' + g.count);
        const body = {
          'zh-CN': '员工提问 ' + s.use.questions + ' 次；答不上 ' + s.quality.unanswered + ' 次；被标有误 ' + wrong + ' 次'
            + (s.effect.savedHours === null ? '' : '；估算节省 ' + s.effect.savedHours + ' 小时（每题按 ' + s.effect.minutes + ' 分钟）')
            + (gaps.length ? '。答不上最多的：' + gaps.join('、') : '') + '。',
          ja: '従業員の質問 ' + s.use.questions + ' 件、回答できなかった質問 ' + s.quality.unanswered + ' 件、誤りの報告 ' + wrong + ' 件'
            + (s.effect.savedHours === null ? '' : '、削減時間の見積もり ' + s.effect.savedHours + ' 時間（1 件 ' + s.effect.minutes + ' 分で計算）')
            + (gaps.length ? '。回答できなかった質問の上位：' + gaps.join('、') : '') + '。',
          en: s.use.questions + ' questions from employees; ' + s.quality.unanswered + ' not answered; ' + wrong + ' reported as wrong'
            + (s.effect.savedHours === null ? '' : '; about ' + s.effect.savedHours + ' hours saved (' + s.effect.minutes + ' minutes per question)')
            + (gaps.length ? '. Most often not answered: ' + gaps.join(', ') : '') + '.',
        };
        context.notifications?.notify(row.tenant, owners, { kind: 'alert', link: '/insights?days=7', matter: 'effect-week', title: { 'zh-CN': '上周效果报告', ja: '先週の効果レポート', en: 'Last week’s results' }, body });
        run('UPDATE effect_settings SET last_week=? WHERE tenant=?', key, row.tenant);
        sent++;
      } catch (error) {
        console.error(JSON.stringify({ event: 'effect_report_failed', error: String(error?.message || error).slice(0, 200) }));
      }
    }
    return sent;
  }
  return { settings, saveSettings, saved, keepBaseline, dropBaseline, compare, weeklyTick };
}
