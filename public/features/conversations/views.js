import { t as tr, html, getLocale, languageSwitch } from '../../i18n.js';
import { $, esc, button, field, sceneLabel, time } from '../../ui/primitives.js';
import {answerHtml} from '../../ui/answer.js';
import { routeText } from '../../ui/route.js';
export function createConversationViews(readState) {
  function chatPanel() {
    const { canEdit, chatMode, chatDraft, chatItems, current } = readState();
    return html`<section class="panel">
      <div class="panel-head">
        <div>
          <h2>${canEdit() ? tr('测试与问答') : tr('向企业助手提问')}</h2>
          <span class="muted">每次提问独立检索；不自动发送历史会话。</span>
        </div>
        ${button(tr('加载历史'), 'historyChat', 'text-btn')}
      </div>
      <div class="question-line">
        <label
          >运行方式<select id="chat-mode">
            <option value="retrieval" ${chatMode === 'retrieval' ? 'selected' : ''}>
              检索验证（不调用回答模型）
            </option>
            <option value="model" ${chatMode === 'model' ? 'selected' : ''}>真实模型回答</option>
          </select></label
        >${canEdit()
          ? html`<label
              >资料版本<select id="chat-draft">
                <option value="true" ${chatDraft ? 'selected' : ''}>最新草稿</option>
                <option value="false" ${!chatDraft ? 'selected' : ''}>已发布版本</option>
              </select></label
            >`
          : tr('<span class="badge green">使用已发布资料</span>')}
      </div>
      <div id="chat-list" class="wide-chat">
        ${chatItems.length
          ? chatItems.map(chatHTML).join('')
          : `<div class="message">${esc(current.config.welcome)}</div>`}
      </div>
      <form class="chat-form" data-form="chat">
        <input
          name="question"
          aria-label="问题"
          required
          maxlength="2000"
          placeholder="输入与你的企业资料有关的问题…"
        /><button class="primary">发送</button>
      </form>
      <p class="muted">
        启用向量检索时，问题也会发送给嵌入模型。回答需核对引用。设为“自动”时，规则拿不准的问题会把问题本身发给回答模型来选读取方式；Wiki 查不到时改查原文。
      </p>
    </section>`;
  }
  function chatHTML(c) {
    return html`<div class="chat-pair">
      <div class="message user">${esc(c.question)}</div>
      <div class="message">
        ${answerHtml(c.answer,c.sources,'chat-'+c.id)}${(c.sources || [])
          .map(
            (s, i) =>
              html`<details class="source" id="chat-${esc(c.id)}-${i+1}">
                <summary>[${i + 1}] ${esc(s.name)} · v${s.version}${s.location?.label ? ' · ' + esc(s.location.label) : ''}</summary>
                <div class="source-meta">检索片段 ${s.index}，不是整份文件</div>
                <pre>${esc(s.text)}</pre>
              </details>`,
          )
          .join('')}
        ${c.route ? `<div class="source-meta route-line">${esc(routeText(c.route, getLocale()))}</div>` : ''}
        <div class="source-meta">
          ${c.mode === 'model' ? tr('模型问答') : tr('检索验证')} · ${c.elapsed || 0} ms ·
          ${c.tokens || 0} ${tr('回答模型 tokens（不含嵌入）')}
          ${(c.sources || []).some((s) => s.retrieval === 'hybrid')
            ? ' · ' + tr('向量与关键词混合检索')
            : ''}
        </div>
        ${c.id
          ? `<div class="feedback">${button(tr('✓ 正确'), 'feedback', '', html`data-id="${c.id}" data-value="正确"`)}${button(tr('需要修改'), 'feedback', '', html`data-id="${c.id}" data-value="需要修改"`)}</div>`
          : ''}
      </div>
    </div>`;
  }
  return { chatPanel, chatHTML };
}
