import { t as tr, html, getLocale, languageSwitch, translateMessage } from '../../i18n.js';
import { $, esc, button, field, sceneLabel, time } from '../../ui/primitives.js';
import { icon } from '../../ui/icons.js';
import { pageById, say } from '../../ui/pages.js';
export function createAssistantViews(readState) {
  // The administrator's first steps, in order, each with the button that does it.
  // Hidden once the four that can be checked are done.
  function setupGuide() {
    const { assistants, setup } = readState();
    if (!setup) return '';
    const ja = getLocale() === 'ja', L = (zh, j, e) => (ja ? j : getLocale() === 'en' ? (e ?? translateMessage(zh, 'en')) : zh);
    const m = setup.model || {};
    const published = assistants.find((a) => a.published), first = assistants[0];
    const unpublished = assistants.find((a) => !a.published) || first;
    const steps = [
      { done: !!(m.model && (m.mode !== 'cloud' || m.hasKey)), title: L('连接模型', 'モデルを接続'),
        text: L('选内网模型或云端服务，填好地址、模型名和密钥。', '社内モデルかクラウドを選び、アドレス・モデル名・キーを入力します。'),
        action: `<a class="secondary" href="/start#model">${L('去连接', '接続する', 'Connect')}</a>` },
      { done: assistants.length > 0, title: L('选行业，放入资料', '業種を選び、資料を入れる', 'Choose your industry and add documents'),
        text: L('选一个行业会自动建好助手、表格和提醒，可以先放示例数据试用；之后再上传制度、手册等文件。', '業種を選ぶとアシスタント・表・通知が自動で用意され、サンプルデータで試せます。その後、規程やマニュアルを入れます。', 'Choosing an industry sets up the assistant, tables and reminders, with sample data to try; then upload your policies and manuals.'),
        action: first ? button(L('打开助手', '開く'), 'openAssistant', 'secondary', `data-id="${first.id}"`) : `<span class="setup-actions"><a class="secondary" href="/start#industry">${L('选行业', '業種を選ぶ', 'Choose industry')}</a>${button(L('自己创建', '自分で作成', 'Create my own'), 'newAssistant', 'secondary')}</span>` },
      { done: !!published, title: L('验收并发布', '受け入れテストと公開'),
        text: L('写几道标准问答跑一遍，通过后发布，员工才能用。', '標準の質問で確認し、通過したら公開します。公開後に従業員が使えます。'),
        action: unpublished ? button(L('去发布', '公開へ'), 'openAssistant', 'secondary', `data-id="${unpublished.id}"`) : '' },
      { done: (setup.members || 0) > 1, title: L('邀请员工', '従業員を招待'),
        text: L('生成邀请码发给同事，或在员工管理里批量导入。', '招待コードを送るか、従業員管理で一括登録します。'),
        action: button(L('去邀请', '招待する'), 'nav', 'secondary', 'data-page="members"') },
    ];
    const done = steps.filter((x) => x.done).length;
    if (done === steps.length) return '';
    const next = steps.findIndex((x) => !x.done);
    return `<section class="setup-guide" aria-label="${L('开始使用', 'はじめに')}">
      <div class="setup-guide-intro">
        <h2>${L('开始使用', 'はじめに')}</h2>
        <p>${L('按顺序做完这四步，员工就能在员工入口提问了。', 'この4つを順に終えると、従業員が従業員ページで質問できます。')}</p>
        <p><a class="setup-wizard-link" href="/status">${L('哪里还没弄好？看配置状态', 'どこが未設定？設定の状態を見る', 'What is left? See setup status')}</a></p>
        <div class="muted">${L(`已完成 ${done} / ${steps.length}`, `${done} / ${steps.length} 完了`, `${done} of ${steps.length} done`)}</div>
        <div class="setup-progress" aria-hidden="true">${steps.map((x) => `<i class="${x.done ? 'done' : ''}"></i>`).join('')}</div>
      </div>
      <ol class="setup-steps">${steps
        .map((x, i) => `<li class="setup-step ${x.done ? 'done' : ''} ${i === next ? 'next' : ''}"><span class="setup-marker" aria-hidden="true">${x.done ? icon('check') : i + 1}</span><div><strong>${x.title}</strong><span>${x.done ? L('已完成', '完了') : x.text}</span></div>${x.done ? '' : x.action}</li>`)
        .join('')}</ol>
    </section>`;
  }
  function assistantList() {
    const { assistants, canEdit } = readState();
    return html`<div class="heading">
        <div>
          <h1>${say(pageById('assistants').title, getLocale())}</h1>
          <p>为不同团队创建助手，让知识各就其位。</p>
        </div>
        ${canEdit()
          ? '<div class="inline">' +
            button(({ ja: '質問する', en: 'Ask' })[getLocale()] || '开始提问', 'openAsk', 'primary') +
            button(({ ja: '企業導入ガイド', en: 'Company setup guide' })[getLocale()] || '企业接入向导', 'requirementsWizard') +
            button(tr('导入企业需求'), 'importRequirements') +
            button(tr('＋ 创建助手'), 'newAssistant') +
            '</div>'
          : ''}
      </div>
      ${setupGuide()}
      ${assistants.length
        ? `<section class="assistant-list" aria-label="${tr('我的助手')}">${assistants
            .map((a) => `<div class="assistant-row">
              <span class="assistant-mark" aria-hidden="true">${esc([...(a.name || '助')][0])}</span>
              <div class="assistant-main"><h3>${esc(a.name)}</h3><p>${esc(sceneLabel(a.config?.scene || tr('企业知识问答')))}</p></div>
              <span class="${a.published ? 'stamp' : 'badge'}">${a.published ? tr('已发布') : tr('草稿')}</span>
              <span class="inline">${button(({ ja: '質問', en: 'Ask' })[getLocale()] || '提问', 'openAsk', 'primary', `data-id="${a.id}"`)}${canEdit() ? button(tr('管理助手'), 'openAssistant', 'secondary', `data-id="${a.id}"`) : ''}</span>
            </div>`)
            .join('')}</section>`
        : `<section class="panel empty"><h2>${canEdit() ? tr('创建第一个专属助手') : tr('还没有可用助手')}</h2><p>${canEdit() ? tr('先定义服务对象，再加入企业资料。这里没有混入示例知识。') : tr('请联系管理员创建并发布助手。')}</p></section>`}`;
  }
  function diff() {
    const { current } = readState();
    if (!current.release) return [tr('首次发布：全部配置与资料')];
    const old = current.release.snapshot,
      changes = [];
    if (JSON.stringify(old.config) !== JSON.stringify(current.config))
      changes.push(tr('助手职责、品牌、名称或回答设置已修改'));
    for (const d of current.docs) {
      const prior = old.docs.find((x) => x.id === d.id);
      if (!prior) changes.push(tr('新增资料：') + d.name);
      else if (prior.version !== d.version)
        changes.push(tr('更新资料：') + d.name + '（v' + prior.version + ' → v' + d.version + '）');
    }
    for (const d of old.docs)
      if (!current.docs.some((x) => x.id === d.id)) changes.push(tr('移除资料：') + d.name);
    return changes;
  }
  function detailPage() {
    const { current, canEdit, tab, docsPanel, chatPanel, releasePanel, brandPanel } = readState();
    const c = current.config;
    return html`<div class="heading">
        <div>
          <a href="#" data-action="nav" data-page="assistants" class="muted-link">← 所有助手</a>
          <h1>${esc(c.name)}</h1>
          <p>
            ${esc(sceneLabel(c.scene))} ·
            ${current.release
              ? tr('已发布 v') + current.release.version
              : current.releaseVersion
                ? tr('已发布 v') + current.releaseVersion
                : tr('尚未发布')}
          </p>
        </div>
        ${canEdit() ? button(tr('归档助手'), 'archive', 'danger') : ''}
      </div>
      ${canEdit()
        ? `<div class="section-tabs">${[
            ['readiness', tr('开通检查')],
            ['config', tr('职责配置')],
            ['brand', tr('品牌与预览')],
            ['docs', tr('知识资料')],
            ['chat', tr('问答测试')],
            ['tests', tr('回归测试')],
            ['acceptance', tr('八类验收')],
            ['release', tr('版本发布')],
          ]
            .map(([n, t]) => button(t, 'tab', tab === n ? 'active' : '', `data-tab="${n}"`))
            .join('')}</div>`
        : ''}
      <div class="local-panel">
        ${tab === 'readiness'
          ? '<section id="readiness-body" aria-live="polite">' +
            tr('正在读取验收状态…') +
            '</section>'
          : tab === 'brand'
            ? brandPanel(current.config)
            : tab === 'config'
              ? configPanel()
              : tab === 'docs'
                ? docsPanel()
                : tab === 'chat'
                  ? chatPanel()
                  : tab === 'tests'
                    ? tr('<section class="panel" id="test-body">正在加载测试题…</section>')
                    : tab === 'acceptance'
                      ? tr(
                          '<section class="panel" id="acceptance-body">正在读取验收状态…</section>',
                        )
                      : releasePanel()}
      </div>`;
  }
  function configPanel() {
    const { current } = readState();
    const c = current.config;
    return html`<section class="panel">
      <h2>让助手了解自己的职责</h2>
      <p class="panel-desc">配置会在发布后用于模型回答。资料内容不会覆盖这里的系统职责。</p>
      <form data-form="config">
        <label
          >${tr('企业术语（每行 中文=日本語|别名）')}<textarea
            name="glossary"
            rows="3"
            maxlength="4000"
          >
${esc(c.glossary || '')}</textarea
          >
        </label>
        <div class="field-grid">
          ${field(tr('助手名称'), 'name', c.name, 'text', 'required maxlength="80"')}<label
            >主要用途<select name="scene">
              ${['员工助手', '客户客服', '销售顾问', '其他']
                .map(
                  (s) =>
                    `<option value="${esc(s)}" ${c.scene === s ? 'selected' : ''}>${esc(tr(s))}</option>`,
                )
                .join('')}
            </select></label
          >
        </div>
        <div class="note">
          建议写清：服务谁、解决哪些问题、遇到不确定情况联系谁。例如：“帮助新员工查找报销规定；无依据时联系财务。”
        </div>
        <label style="margin-top:20px"
          >工作职责<textarea name="mission" rows="5" required maxlength="4000">
${esc(c.mission)}</textarea
          >
        </label>
        <div class="field-grid">
          ${field(tr('回答风格'), 'tone', c.tone, 'text', 'required maxlength="100"')}${field(
            tr('欢迎语'),
            'welcome',
            c.welcome,
            'text',
            'required maxlength="300"',
          )}
        </div>
        <label
          >回答边界<select name="grounded">
            <option value="true" ${c.grounded ? 'selected' : ''}>
              仅依据授权资料；无依据时说明
            </option>
            <option value="false" ${!c.grounded ? 'selected' : ''}>
              允许一般性解释，但不能编造企业事实
            </option>
          </select></label
        >
        <label
          >模型发送范围<select name="modelPolicy" required>
            <option value="" ${!c.modelPolicy ? 'selected' : ''}>请选择发送范围</option>
            <option value="local-only" ${c.modelPolicy === 'local-only' ? 'selected' : ''}>
              仅本机或企业内网
            </option>
            <option value="configured" ${c.modelPolicy === 'configured' ? 'selected' : ''}>
              允许企业已配置的模型（含云端）
            </option>
          </select></label
        >
        <p class="note">
          限制适用于整个助手的问题与资料；收紧限制立即影响旧发布版本。内网模型自身是否转发数据需另行核查。
        </p>
        <div class="form-footer">
          <span class="muted">当前配置修订 ${current.revision} · 防止覆盖其他人的编辑</span
          ><button class="primary">保存配置</button>
        </div>
      </form>
    </section>`;
  }
  return { setupGuide, assistantList, diff, detailPage, configPanel };
}
