import { t, html } from '../../i18n.js';
import { esc, field, button } from '../../ui/primitives.js';
import { EMBEDDING_PRESETS } from './views.js';
export function embeddingPanel(m) {
  // Off by default and folded: keyword search works without it; it pays off once there are many documents.
  return html`<section class="panel local-panel">
    <details class="embedding-fold" ${m.enabled ? 'open' : ''}><summary><h2>嵌入模型与向量 RAG</h2><span class="muted">${m.enabled ? t('已启用') + ' · ' + esc(m.model || '') : t('未启用：现在用关键词检索。资料多了再开，可提高找资料的准确度。')}</span></summary>
    <p>
      嵌入模型将资料和问题转换为向量。启用后，获准的企业资料（包括管理员资料）会发送到此模型；回答模型单独配置。
    </p>
    <div class="model-presets">
      <span class="muted">${t('常用服务一键填写')}</span>
      ${EMBEDDING_PRESETS.map((p) => `<button type="button" class="secondary" data-action="embeddingPreset" data-preset="${p.id}">${esc(t(p.label))}</button>`).join('')}
    </div>
    <form data-form="embedding">
      <input type="hidden" name="revision" value="${esc(m.revision)}" /><label
        >检索方式<select name="enabled">
          <option value="false" ${!m.enabled ? 'selected' : ''}>关键词检索</option>
          <option value="true" ${m.enabled ? 'selected' : ''}>向量与关键词混合检索</option>
        </select></label
      ><label
        >数据去向<select name="mode">
          <option value="local" ${m.mode !== 'cloud' ? 'selected' : ''}>本机 / 企业内网</option>
          <option value="cloud" ${m.mode === 'cloud' ? 'selected' : ''}>云端服务（HTTPS）</option>
        </select></label
      ><label
        >嵌入接口<select name="protocol">
          <option value="ollama" ${m.protocol !== 'compatible' ? 'selected' : ''}>
            Ollama /api/embed
          </option>
          <option value="compatible" ${m.protocol === 'compatible' ? 'selected' : ''}>
            Embeddings /v1/embeddings
          </option>
        </select></label
      >${field(
        t('服务基础地址'),
        'baseUrl',
        m.baseUrl || 'http://127.0.0.1:11434',
        'url',
        'maxlength="500"',
      )}${field(t('嵌入模型名称'), 'model', m.model || '', 'text', 'maxlength="200" list="embedding-names"')}<datalist id="embedding-names">${[...new Set([m.model, 'qwen3-embedding:0.6b'].filter(Boolean))].map((name) => `<option value="${esc(name)}"></option>`).join('')}</datalist>${field(
        t('嵌入模型的 API 密钥（不是上面回答模型的密钥）'),
        'apiKey',
        '',
        'password',
        'autocomplete="off" maxlength="1000"',
      )}
      <p>${esc(t(m.hasKey ? '已保存密钥；留空保留原值' : '不需要认证可留空'))}</p>
      <label
        >已存密钥处理<select name="clearKey">
          <option value="false">保留已有密钥（新值会替换）</option>
          <option value="true">清除已有密钥</option>
        </select></label
      >${field(
        t('最低相似度'),
        'minScore',
        m.minScore ?? 0.45,
        'number',
        'min="0" max="1" step="0.01"',
      )}${field(
        t('问题前缀（按模型说明填写）'),
        'queryPrefix',
        m.queryPrefix || '',
        'text',
        'maxlength="300"',
      )}${field(
        t('资料前缀（按模型说明填写）'),
        'documentPrefix',
        m.documentPrefix || '',
        'text',
        'maxlength="300"',
      )}
      <p class="note">
        更改配置会重建索引并使旧验收失效。模型权重更换后也需重新保存配置。索引失败不会自动回退；请用企业样题校准相似度阈值。
      </p>
      <button class="primary">保存嵌入配置</button>
    </form>
    ${button(t('测试嵌入连接'), 'testEmbedding')}
    <div id="embedding-result" aria-live="polite"></div>
    </details>
  </section>`;
}
export function indexPanel(s) {
  const labels = {
    disabled: '未启用',
    queued: '等待同步',
    building: '正在构建',
    ready: '索引就绪',
    failed: '索引失败',
  };
  return html`<h3>向量索引</h3>
    <p>
      ${esc(t(labels[s.state] || s.state))} · ${s.chunks} ${esc(t('片段'))} · ${s.dimensions}
      ${esc(t('维度'))}
    </p>
    <p>${esc(t(s.error || ''))}</p>
    ${s.enabled ? button(t('重建索引'), 'rebuildIndex') : ''}`;
}
