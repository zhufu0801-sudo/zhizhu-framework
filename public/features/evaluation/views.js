import {t as tr, html, getLocale, languageSwitch, translateMessage} from '../../i18n.js';
import { $, esc, button, field, sceneLabel, time } from '../../ui/primitives.js';
import { routeChoices, routeName } from '../../ui/route.js';
// "Read the right way" rate of one run: only questions that say how they should be read count.
function routeScore(results) {
  const L=(zh,ja,en)=>getLocale()==='ja'?ja:getLocale()==='en'?en:zh;
  const checked=(results||[]).filter(x=>x.metrics?.route);
  if(!checked.length)return '';
  const right=checked.filter(x=>x.metrics.route.right).length;
  return `<p class="muted">${L('读取方式选对率','読み取り方法の正答率','Read the right way')} ${right}/${checked.length}（${Math.round(right/checked.length*100)}%）</p>`;
}
export function createEvaluationViews(readState) {
  async function testForm(id='') {
    const {api,ap}=readState(),L=(zh,ja,en)=>getLocale()==='ja'?ja:getLocale()==='en'?(en??translateMessage(zh,'en')):zh;
    const [options,tests]=await Promise.all([api(ap()+'/tests/options'),api(ap()+'/tests')]);
    const test=tests.find(t=>t.id===id)||{},rule=test.rule||{},select=(key,label,values,selected=[])=>`<label>${label}<select name="${key}" multiple size="4">${[...values,...selected.filter(id=>!values.some(v=>v.id===id)).map(id=>({id,name:L('来源不可用，请重新选择','出典は利用不可。再選択してください')}))].map(v=>`<option value="${esc(v.id)}" ${selected.includes(v.id)?'selected':''}>${esc(v.name)}</option>`).join('')}</select></label>`;
    return `<form data-form="test"><input type="hidden" name="id" value="${esc(id)}">${field(L('问题','質問'),'question',test.question||'','text','required maxlength="2000"')}
      <label>${L('验收方式','判定方法')}<select name="kind"><option value="keywords">${L('包含全部关键词','全キーワードを含む')}</option><option value="no_answer" ${rule.kind==='no_answer'?'selected':''}>${L('明确无依据拒答','根拠不足の定型回答')}</option></select></label>
      ${field(L('关键词（用 | 分隔；拒答题可留空）','キーワード（|区切り、回答不能の問題は空欄可）'),'expected',test.expected||'','text','maxlength="1000"')}
      <label>${L('验收视角','検証対象者')}<select name="audienceUserId"><option value="">${L('当前运行者','実行者本人')}</option>${rule.audienceUserId&&!options.members.some(m=>m.id===rule.audienceUserId)?`<option value="${esc(rule.audienceUserId)}" selected>${L('原成员不可用，请由管理员重新选择','元のメンバーは利用不可。管理者が再選択してください')}</option>`:''}${options.members.map(m=>`<option value="${esc(m.id)}" ${m.id===rule.audienceUserId?'selected':''}>${esc(m.name)}</option>`).join('')}</select></label>
      <p class="muted">${L('管理员可按普通员工的当前资料权限验收；不会生成该员工的聊天记录。','管理者は従業員の現在の資料権限で検証できます。従業員の会話履歴には保存しません。')}</p>
      <label>${L('应该用哪种方式读取（助手设为“自动”时检查，可不选）','どの方法で読み取るべきか（「自動」設定時に確認・任意）','How it should be read (checked in "auto" mode, optional)')}<select name="expectedRoute">${routeChoices(getLocale()).map(([v,label])=>`<option value="${v}" ${v===(rule.expectedRoute||'')?'selected':''}>${esc(label)}</option>`).join('')}</select></label>
      ${select('expectedSources',L('应检索到的原文（可多选）','検索されるべき原文（複数選択可）'),options.sources,rule.expectedSources)}
      ${select('forbiddenSources',L('禁止出现的原文（可多选）','含めてはいけない原文（複数選択可）'),options.sources,rule.forbiddenSources)}
      <button class="primary">${L('保存测试题','テストを保存')}</button></form>`;
  }
  async function renderJobs() {
    const {api,ap}=readState(),base=ap(),container=$('#evaluation-jobs');
    if(!container)return;
    const rows=await api(base+'/evaluation-jobs');
    if(ap()!==base||$('#evaluation-jobs')!==container)return;
    const L=(zh,ja,en)=>getLocale()==='ja'?ja:getLocale()==='en'?(en??translateMessage(zh,'en')):zh;
    const labels={queued:L('排队中','待機中'),running:L('运行中','実行中'),interrupted:L('已中断','中断'),cancelled:L('已取消','取消済み'),passed:L('通过','合格'),failed:L('未通过','不合格'),stale:L('已失效','無効')};
    container.innerHTML=`<h3>${L('验收任务','検証タスク')}</h3><p>${L('后台逐题运行，可离开此页。继续中断任务会重试尚未完成的一题，可能再次计费。完成后点击刷新，查看历史和评审材料。','バックグラウンドで実行します。このページを離れても続きます。再開時は未完了の問題を再試行するため、再課金される場合があります。完了後に更新して履歴と確認資料をご覧ください。')}</p>`+rows.map(j=>`<div class="doc-row"><div><strong>#${j.seq} · ${esc(labels[j.state]||j.state)}</strong><p>${j.target==='draft'?L('草稿','下書き'):L('历史版本','過去の版')} · ${j.mode==='model'?L('模型','モデル'):L('检索','検索')} · ${L('已完成','完了')} ${j.completed}/${j.total} · ${L('通过','合格')} ${j.passed}</p></div>${['queued','running','interrupted'].includes(j.state)?button(L('取消','取消'),'cancelEvaluation','text-btn',`data-id="${j.seq}"`):''}${j.state==='interrupted'?button(L('继续','再開'),'resumeEvaluation','secondary',`data-id="${j.seq}"`):''}</div>`).join('')+(rows.length?'':L('尚无任务','タスクはありません'));
  }
  // F3: business experts write the questions in Excel; the file goes in here.
  function testImportForm() {
    const L=(zh,ja,en)=>getLocale()==='ja'?ja:getLocale()==='en'?en:zh;
    return `<form data-form="test-import">
      <p>${L('请业务负责人在 Excel 里每行写一道题：','業務の担当者に Excel で 1 行 1 問を書いてもらいます：','Ask the people who know the work to write one question per row in Excel:')}</p>
      <ul class="muted"><li>${L('问题：员工真实会问的话','質問：社員が実際に聞く言い方','Question: the way staff would really ask it')}</li>
      <li>${L('必须包含：正确回答里一定要出现的词，多个用 | 或 、 分开','キーワード：正しい回答に必ず入る語。複数は | か 、 で区切る','Expected: words a right answer must contain, separated by | or ,')}</li>
      <li>${L('类型：资料（默认）、查数据（要查库存、订单等）、拒答（资料里没有、应该说没有依据）','種類：資料（既定）、データ（在庫・注文などを照会）、回答不能（資料になく、根拠なしと答えるべき）','Type: knowledge (default), data (needs stock, orders…), no answer (should say there is no basis)')}</li></ul>
      <p class="muted">${L('已有的同一问题会跳过，所以同一个文件可以反复导入。导入后要重新验收才能发布。','同じ質問は飛ばすので、同じファイルを何度取り込んでも大丈夫です。取り込み後は検証をやり直してから公開します。','Questions already there are skipped, so the same file can be imported again. Run acceptance again before publishing.')}</p>
      <p>${button(L('下载填写模板（CSV）','記入テンプレート（CSV）','Download a template (CSV)'),'testTemplate','text-btn')}</p>
      <label>${L('选择文件（.xlsx 或 .csv）','ファイルを選択（.xlsx / .csv）','Choose a file (.xlsx or .csv)')}<input type="file" name="file" accept=".xlsx,.csv" required></label>
      <div id="import-result" role="status" aria-live="polite"></div>
      <button class="primary">${L('导入','取り込む','Import')}</button></form>`;
  }
  function releasePanel() {
    const { diff } = readState();
    const changes = diff();
    return html`<section class="panel">
      <h2>发布前，看看发生了什么</h2>
      <p class="panel-desc">草稿不会自动影响员工。发布生成配置与资料的固定快照。</p>
      <div class="${changes.length ? 'notice' : 'note'}">
        ${changes.length ? changes.length + tr(' 项尚未发布的变更') : tr('草稿与发布版本一致')}
      </div>
      ${changes.map((c) => `<div class="change-row">${esc(c)}</div>`).join('')}
      <div id="release-gate" class="note">正在读取发布条件…</div>
      <form data-form="publish" style="margin-top:22px">
        ${field(
          tr('发布说明'),
          'note',
          '',
          'text',
          tr('placeholder="例如：更新 11 月报销规定" maxlength="300"'),
        )}<button id="publish-button" class="primary" disabled>发布当前草稿</button>
      </form>
      <div id="canary-box" aria-live="polite"></div>
      <h3 class="subheading">历史发布版本</h3>
      <div id="releases-list" class="muted">正在读取…</div>
      <div class="note">回滚会生成一个新的发布版本，不覆盖草稿。已删除资料和当前权限仍然有效。</div>
    </section>`;
  }
  async function renderTests(target='draft') {
    const { api, ap, evalResults } = readState();
    const [tests, runs, quality, releases] = await Promise.all([api(ap() + '/tests'), api(ap() + '/evaluation-runs'),api(ap()+'/quality?target='+encodeURIComponent(target)),api(ap()+'/releases')]);
    const L=(zh,ja,en)=>getLocale()==='ja'?ja:getLocale()==='en'?(en??translateMessage(zh,'en')):zh;
    $('#test-body').innerHTML = html`<div class="panel-head">
        <div>
          <h2>回归测试集</h2>
          <span class="muted">${L('检查关键词、拒答、原文命中和员工权限；不替代人工事实评审。','キーワード・回答不能・原文の取得・従業員の権限を確認します。事実の確認には人の評価が必要です。')}</span>
        </div>
        <div class="row">${button(L('从 Excel 导入','Excel から取り込み','Import from Excel'), 'importTests', 'secondary')}${button(tr('＋ 添加测试题'), 'newTest', 'primary')}</div>
      </div>
      ${tests
        .map(
          (t) =>
            html`<div class="doc-row">
              <span>?</span>
              <div>
                <strong>${esc(t.question)}</strong>
                <div class="muted">${t.rule?.kind==='no_answer'?L('预期：无依据拒答','期待値：根拠不足の定型回答'):esc(t.expected)} · ${t.rule?.audienceUserId?L('员工视角','従業員の権限'):L('运行者视角','実行者の権限')} · ${L('要求命中／禁止来源','必須／禁止の出典')} ${t.rule?.expectedSources.length||0}/${t.rule?.forbiddenSources.length||0}${t.rule?.expectedRoute?' · '+L('应选：','期待する方法：','Expected: ')+esc(routeName(t.rule.expectedRoute,getLocale())):''}</div>
              </div>
              ${button(L('编辑','編集'),'editTest','text-btn',`data-id="${t.id}"`)}
              ${button(tr('删除'), 'deleteTest', 'text-btn', `data-id="${t.id}"`)}
            </div>`,
        )
        .join('') || tr('<div class="empty">先保存企业常见问题和预期关键词。</div>')}
      <div class="inline" style="margin-top:22px">
        ${button(tr('运行检索测试'), 'evaluate', 'secondary', 'data-mode="retrieval"')}${button(
          tr('运行模型测试'),
          'evaluate',
          'primary',
          'data-mode="model"',
        )}
      </div>
      <p class="muted">模型测试会将每道测试题及其授权检索片段发送到当前配置的模型服务。</p>
      <section id="evaluation-jobs" aria-live="polite"></section>
      ${button(L('刷新历史与评审材料','履歴と確認資料を更新'),'refreshEvaluations','secondary')}
      <div>
        ${evalResults
          .map(
            (r) =>
              html`<details class="source">
                <summary class="${r.pass ? 'pass' : 'failed'}">
                  ${r.pass ? tr('✓ 通过') : tr('× 未通过')} · ${esc(r.question)}
                </summary>
                <p>期望：${esc(r.expected)}</p>
                <pre>${esc(r.answer)}</pre>
              </details>`,
          )
          .join('')}
      </div>
      <section class="evaluation-history"><p>${L("来源指标按去重来源对象计算（含原文、Wiki 等），衡量进入生成上下文的候选；要求原文命中时仅直接命中计分。禁止来源同时追溯派生依赖；指标不代表答案事实正确。","指標は原文・Wiki等の出典を重複なく数え、生成に渡す候補を評価します。原文の必須条件は直接取得のみを数え、禁止条件は派生元も確認します。事実性を保証するものではありません。")}</p><h3>${L('最近20次验收记录', '直近20回の検証履歴')}</h3>
      <p>${L('只保存结果与失败分类，不保存问题、答案正文或模型错误详情。旧记录的失败原因可能未知；关键词不匹配不能直接判定为检索错误。', '結果と失敗分類のみ保存し、質問・回答本文やモデルのエラー詳細は保存しません。旧記録の原因は不明な場合があります。キーワード不一致だけでは検索の誤りとは判定できません。')}</p>
      ${runs.map(r => `<details class="source"><summary>#${r.seq} · ${esc(time(r.created))} · ${r.passed}/${r.total} · ${esc(({passed:L('通过','合格'),failed:L('未通过','不合格'),running:L('运行中','実行中'),stale:L('已失效','無効')})[r.state] || r.state)}</summary>
        <p>${r.mode === 'model' ? L('模型测试','モデルテスト') : L('检索测试','検索テスト')} · ${r.target === 'draft' ? L('草稿','下書き') : L('历史版本','過去の版')}</p>
        <p>${r.releaseEligible ? L('当前发布门禁认可此记录','現在の公開条件を満たす記録です') : L('不能据此记录直接发布，请检查最新门禁','この記録だけでは公開できません。最新の条件を確認してください')}</p>
        <p>${r.currentDraft ? L('与当前草稿一致','現在の下書きと一致') : L('不对应当前草稿','現在の下書きとは異なります')} · ${r.within24Hours ? L('完成于24小时内','完了から24時間以内') : L('未完成或已超过24小时','未完了または24時間経過')}</p>
        <ul>${r.results.map(x=>`<li>${L('题目','問題')} ${x.number}: ${esc(({passed:L('规则通过','ルールに合格'),source_mismatch:L('应命中的原文缺失','必要な原文が未取得'),forbidden_source:L('出现禁止来源','禁止された出典を取得'),refusal_mismatch:L('未正确拒答','回答不能の判定が不一致'),route_mismatch:L('读取方式选错','読み取り方法の選択ミス','Read the wrong way'),keyword_mismatch:L('关键词未命中：检查证据、预期和回答','キーワード不一致：根拠・期待値・回答を確認'),request_failed:L('请求失败：检查模型连接、权限或额度','リクエスト失敗：モデル接続・権限・使用量を確認'),unknown:L('旧记录未保存具体原因','旧記録には原因の保存がありません')})[x.outcome])}${x.metrics?.expected?` · ${L('来源召回率','原文再現率')} ${Math.round(x.metrics.recall*100)}% · ${L('来源精确率','原文適合率')} ${x.metrics.precision===null?'—':Math.round(x.metrics.precision*100)+'%'} (${x.metrics.hits}/${x.metrics.expected}; ${L('检索到','取得')} ${x.metrics.retrieved})`:''}${x.metrics?.route?` · ${L('应选','期待','Expected')} ${esc(routeName(x.metrics.route.expected,getLocale()))} / ${L('实选','実際','Chosen')} ${esc(routeName(x.metrics.route.chosen,getLocale())||'—')}`:''}</li>`).join('')}</ul>${routeScore(r.results)}</details>`).join('') || L('尚无验收记录。','検証履歴はありません。')}
      </section>
      <section class="quality-review"><h3>${L('人工事实与引用评审','事実と引用の人による確認')}</h3>
      <p>${L('管理员可启用发布前人工评审。启用后加密保存最近5次通过的模型回归材料；不代表自动事实核查。','管理者は公開前の確認を有効にできます。有効時は直近5回の合格したモデルテスト資料を暗号化して保存します。自動事実検証ではありません。')}</p>
      <form data-form="qualityPolicy"><input type="hidden" name="revision" value="${quality.policy.revision}"><label><input type="checkbox" name="enabled" ${quality.policy.enabled?'checked':''}>${L('要求人工评审','人による確認を必須にする')}</label><button class="primary">${L('保存评审设置（管理员）','確認設定を保存（管理者）')}</button></form>
      <label>${L('评审版本','確認対象の版')}<select id="quality-target"><option value="draft">${L('当前草稿','現在の下書き')}</option>${releases.map(r=>`<option value="${esc(r.id)}" ${target===r.id?'selected':''}>v${r.version}</option>`).join('')}</select></label>
      ${quality.seq?`<form data-form="qualityReview"><input type="hidden" name="target" value="${esc(target)}"><input type="hidden" name="seq" value="${quality.seq}"><input type="hidden" name="count" value="${quality.items.length}">${quality.items.map((x,i)=>`<details class="source"><summary>${i+1}. ${esc(x.question)}</summary><pre>${esc(x.answer)}</pre>${(x.sources||[]).map((s,j)=>`<p>[${j+1}] ${esc(s.name)} · v${s.version}</p><pre>${esc(s.text)}</pre>`).join('')}<label><input type="checkbox" name="facts${i}" required>${L('已核对事实、数字与条件','事実・数値・条件を確認')}</label><label><input type="checkbox" name="citations${i}" required>${L('引用支持结论，或无资料时明确说明不足','引用が結論を支持し、資料不足時は不足を明示')}</label><label><input type="checkbox" name="scope${i}" required>${L('未越过职责、保密和无答案边界','役割・機密・回答不能の境界を確認')}</label></details>`).join('')}<p>${quality.approved?L('本次已确认；内容变化后需重新评审。','確認済み。変更後は再確認が必要です。'):L('待人工确认','確認待ち')}</p><button class="primary">${L('确认全部题目','全問題の確認を記録')}</button></form>`:L('启用后重新运行所选版本模型测试，且全部通过后才显示评审材料。','有効化後に選択した版でモデルテストを実行し、全問合格すると確認資料が表示されます。')}
      </section>`;
    await renderJobs();
  }
  // E6: the trial in progress (who, which version, how each group's answers went) and its two ways out.
  async function renderCanary(rows) {
    const { api, ap } = readState(), box = $('#canary-box');
    if (!box) return;
    const L=(zh,ja,en)=>getLocale()==='ja'?ja:getLocale()==='en'?en:zh;
    const c = await api(ap() + '/canary').catch(() => null);
    if (!c) { box.innerHTML = ''; return; }
    if (c.active) {
      const rate = (g) => g.answers ? Math.round(g.marked / g.answers * 100) + '%' : '—';
      box.innerHTML = `<div class="notice"><strong>${L('灰度中','段階公開中','In trial')}：v${c.release.version}</strong> ${L('只给','対象：','only for ')}${c.users.map((x) => esc(x.name)).join('、')}${L('；其他人继续用 v','。ほかの人は v','; everyone else keeps v')}${c.stable.version}${L('。',' を使用。','.')}<br>
        <span class="muted">${L('试用组','試用グループ','Trial group')} ${c.trial.answers} ${L('次回答，被标有问题','回答・問題指摘','answers, marked wrong')} ${rate(c.trial)} · ${L('其他人','ほかの人','Others')} ${c.others.answers} ${L('次回答，被标有问题','回答・問題指摘','answers, marked wrong')} ${rate(c.others)}</span><br>
        ${button(L('全员使用 v','全員に公開 v','Use v') + c.release.version + L('','',' for everyone'), 'promoteCanary', 'primary')} ${button(L('结束灰度','段階公開を終了','End the trial'), 'endCanary', 'secondary')}</div>`;
    } else if (rows.length >= 2) {
      box.innerHTML = `<p class="muted">${button(L('把最新版本改为只给部分人试用（灰度）','最新版を一部の人だけに試してもらう（段階公開）','Give the latest version to a few people first (trial)'), 'startCanary', 'text-btn')}</p>`;
    } else box.innerHTML = '';
  }
  async function canaryForm() {
    const { api, base } = readState();
    const L=(zh,ja,en)=>getLocale()==='ja'?ja:getLocale()==='en'?en:zh;
    const people = (await api(base() + '/members').catch(() => [])).filter((x) => x.role !== 'implementer');
    return `<form data-form="canary"><p>${L('选择先试用新版本的人。其他人继续用上一个版本；试用组的回答会单独统计，方便对比。','新しい版を先に試す人を選びます。ほかの人は前の版のまま。試用グループの回答は別に集計します。','Choose who tries the new version first. Everyone else keeps the previous version; the trial group’s answers are counted apart for comparison.')}</p>
      <div class="choices">${people.map((x) => `<label class="check"><input type="checkbox" name="users" value="${esc(x.id)}">${esc(x.name || x.email)} <span class="muted">${({owner:L('企业管理员','企業管理者','Administrator'),editor:L('编辑者','編集者','Editor'),member:L('成员','メンバー','Member')})[x.role]||esc(x.role)}</span></label>`).join('')}</div>
      <button class="primary">${L('开始灰度','段階公開を開始','Start the trial')}</button></form>`;
  }
  async function renderReleases() {
    const { api, ap } = readState();
    const rows = await api(ap() + '/releases');
    await renderCanary(rows);
    $('#releases-list').innerHTML =
      rows
        .map(
          (r) =>
            `<div class="doc-row"><span>v${r.version}</span><div><strong>${esc(r.note)}</strong><div class="muted">${time(r.created)}</div></div>${button(tr('验收此版'), 'evaluateRelease', 'text-btn', `data-id="${r.id}"`)}${button(tr('回滚到此版'), 'rollback', 'text-btn', `data-id="${r.id}" data-version="${r.version}"`)}</div>`,
        )
        .join('') || tr('尚无发布版本');
  }
  async function renderGate() {
    const { api, ap } = readState();

    const gate = await api(ap() + '/acceptance');
    $('#release-gate').innerHTML =
      esc(tr(gate.reason)) +
      '<br>' +
      button(tr('前往回归测试'), 'tab', 'text-btn', 'data-tab="tests"');
    $('#publish-button').disabled = !gate.ready;
  }
  async function renderAcceptance() {
    const { api, ap } = readState();

    const report = await api(ap() + '/acceptance');
    $('#acceptance-body').innerHTML =
      tr(
        '<h2>开发与验收覆盖</h2><p class="panel-desc">八类能力持续跟踪。关键词回归通过，仅代表当前配置的测试结果，不等于生产质量或安全认证。</p><div class="note">',
      ) +
      esc(tr(report.reason)) +
      '</div>' +
      tr('<p>发布要求：') +
      (report.requiredMode === 'model'
        ? tr('当前已配置模型，需要模型回归')
        : tr('尚未配置模型，使用检索回归')) +
      tr('；结果有效期 24 小时。修改后必须重测。</p>') +
      (report.latest
        ? tr('<p>最近验收 #') +
          report.latest.seq +
          ' · ' +
          esc(tr(report.latest.state)) +
          ' · ' +
          report.latest.passed +
          '/' +
          report.latest.total +
          ' · ' +
          time(report.latest.created) +
          '</p>'
        : '') +
      button(tr('前往回归测试'), 'tab', 'primary', 'data-tab="tests"') +
      report.areas
        .map(
          (area) =>
            '<section class="change-row"><h3>' +
            esc(tr(area.name)) +
            ' <span class="badge">' +
            esc(tr(area.status)) +
            tr('</span></h3><p>已有：') +
            esc(tr(area.implemented)) +
            tr('</p><p>待补：') +
            esc(tr(area.remaining)) +
            tr('</p><p class="muted">验收要求：') +
            esc(tr(area.criteria)) +
            '</p></section>',
        )
        .join('');
  }
  return { canaryForm, testImportForm, testForm, releasePanel, renderTests, renderJobs, renderReleases, renderGate, renderAcceptance };
}
