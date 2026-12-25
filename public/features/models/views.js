import { t as tr, html, getLocale, languageSwitch } from '../../i18n.js';
import { $, esc, button, field, sceneLabel, time } from '../../ui/primitives.js';
import { MODEL_PRESETS, EMBEDDING_PRESETS, KNOWN_MODELS } from './presets.js';
export { MODEL_PRESETS, EMBEDDING_PRESETS };
export function createModelViews(readState) {
  function modelPanel() {
    const { modelConfig } = readState();
    const m = modelConfig;
    return html`<div class="heading">
        <div>
          <h1>连接公司的模型</h1>
          <p>本机、内网或云端，数据去向由你决定。</p>
        </div>
      </div>
      <section class="panel local-panel">
        <div class="model-destination">
          <strong
            >${m.mode === 'cloud'
              ? tr('当前使用云端模型')
              : m.baseUrl
                ? tr('当前使用本机 / 内网模型')
                : tr('尚未连接模型')}</strong
          >
          <p class="muted">
            ${esc(m.baseUrl || tr('先选择协议并填写服务地址'))} · 不自动回退到其他模型
          </p>
        </div>
        <div class="model-presets">
          <span class="muted">${tr('常用服务一键填写')}</span>
          ${MODEL_PRESETS.map((p) => `<button type="button" class="secondary" data-action="modelPreset" data-preset="${p.id}">${esc(tr(p.label))}</button>`).join('')}
        </div>
        <form data-form="model">
          <input type="hidden" name="revision" value="${m.revision || 0}">
          ${field(
            tr('服务基础地址'),
            'baseUrl',
            m.baseUrl || 'http://127.0.0.1:11434',
            'url',
            'required maxlength="500"',
          )}
          ${field(
            tr('模型名称（必须与部署名称一致）'),
            'model',
            m.model || '',
            'text',
            tr('required maxlength="200" placeholder="填写已经部署的模型名称"') + ' list="model-names"',
          )}<datalist id="model-names">${[...new Set([m.model, ...KNOWN_MODELS].filter(Boolean))].map((name) => `<option value="${esc(name)}"></option>`).join('')}</datalist>${field(
            tr('API 密钥（内网服务未启用认证时可留空）'),
            'apiKey',
            '',
            'password',
            `autocomplete="off" maxlength="1000" placeholder="${m.hasKey ? tr('已保存密钥；留空保留原值') : tr('不需要认证可留空')}"`,
          )}
          <details class="advanced"><summary>${tr('连接方式与高级设置（一般不用改）')} <span class="muted">${esc((m.mode === 'cloud' ? tr('云端') : tr('本机 / 内网')) + ' · ' + ({ ollama: 'Ollama', compatible: 'Chat Completions', responses: 'Responses' }[m.protocol] || 'Ollama'))}</span></summary>
          <div class="field-grid">
            <label
              >数据去向<select name="mode">
                <option value="local" ${m.mode !== 'cloud' ? 'selected' : ''}>
                  本机 / 企业内网
                </option>
                <option value="cloud" ${m.mode === 'cloud' ? 'selected' : ''}>
                  云端服务（HTTPS）
                </option>
              </select></label
            ><label
              >接口协议<select name="protocol" id="model-protocol">
                <option value="ollama" ${!['compatible', 'responses'].includes(m.protocol) ? 'selected' : ''}>
                  Ollama 原生 API
                </option>
                <option value="compatible" ${m.protocol === 'compatible' ? 'selected' : ''}>
                  Chat Completions 兼容接口 / vLLM
                </option>
                <option value="responses" ${m.protocol === 'responses' ? 'selected' : ''}>
                  OpenAI Responses 接口
                </option>
              </select></label
            >
          </div>
          <p class="muted">${tr('Ollama 示例：http://127.0.0.1:11434；vLLM 示例：http://192.168.1.20:8000/v1。地址由服务器访问。')}</p>
          <p class="muted">${tr('OpenAI 示例：https://api.openai.com/v1。OpenAI 较新的模型调用工具时需要选择 Responses 接口。')}</p>
<label
            >已存密钥处理<select name="clearKey">
              <option value="false">保留已有密钥（新值会替换）</option>
              <option value="true">清除已有密钥</option>
            </select></label
          >
          <h3 class="sub">${tr('生成与兼容参数')}</h3>
            <div class="field-grid">
              ${field(tr('最大输出 token'),'outputTokens',m.outputTokens||4096,'number','required min="256" max="32768"')}
              ${field(tr('模型上下文窗口'),'contextTokens',m.contextTokens||32768,'number','required min="8192" max="262144"')}
              ${field(tr('生成超时（秒）'),'timeoutSeconds',m.timeoutSeconds||180,'number','required min="10" max="600"')}
              <label>${tr('兼容 API 输出参数')}<select name="tokenParameter"><option value="max_tokens" ${m.tokenParameter!=='max_completion_tokens'?'selected':''}>max_tokens</option><option value="max_completion_tokens" ${m.tokenParameter==='max_completion_tokens'?'selected':''}>max_completion_tokens</option></select></label>
              <label>${tr('温度参数')}<select name="temperatureMode"><option value="auto" ${m.temperatureMode!=='omit'?'selected':''}>${tr('自动设置')}</option><option value="omit" ${m.temperatureMode==='omit'?'selected':''}>${tr('不发送（部分推理 API）')}</option></select></label>
              <label>${tr('推理强度')}<select name="reasoningEffort">${['', 'none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'].map((v) => `<option value="${v}" ${(m.reasoningEffort || '') === v ? 'selected' : ''}>${v || tr('不发送（由模型服务决定）')}</option>`).join('')}</select></label>
            </div><p class="muted">${tr('上下文窗口应与模型部署一致。本地窗口越大越占内存；API 窗口用于发送前检查，不会改变提供方限制。输出额度可能包含模型思考。')} ${tr('推理强度只对支持它的服务有效，可选值因模型而异；Responses 接口不发送温度参数。')}</p>
          </details>
          <div class="form-footer">
            <span class="muted">密钥仅保存在服务端，使用本机密钥加密。</span
            ><button class="primary">保存模型连接</button>
          </div>
        </form>
        <div style="margin-top:20px">
          ${button(tr('测试连接并列出模型'), 'testModel', 'secondary')}
          ${button(tr('生成测试（消耗额度）'), 'probeModel', 'secondary')}
          <p class="muted">${tr('生成测试只发送固定虚构文本，检查当前配置的回答与引用协议，会计入请求和生成预算。')}</p>
          ${m.check?`<p>${tr('最近生成测试')}：${esc({'zh-CN':['通过','没有通过'],ja:['成功','失敗'],en:['passed','failed']}[getLocale()][m.check.state==='passed'?0:1])} · ${esc(time(m.check.checked))}${m.check.reason?' · '+esc(m.check.reason):''}</p>`:''}
        </div>
        <div id="model-result"></div>
        <div class="note">
          内网模式只接受本机或私有内网地址，不调用公共云端备用模型。无法连接时直接报错。此设置不管理模型服务自身的外部转发行为。
        </div>
      </section>`;
  }
  return { modelPanel };
}
