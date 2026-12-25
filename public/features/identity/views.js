import { t as tr, html, getLocale, languageSwitch } from '../../i18n.js';
import { waitingPage } from '../../ui/sign-in-first.js';
import { $, esc, button, field, sceneLabel, time } from '../../ui/primitives.js';
export function createIdentityViews(readState) {
  function renderAuth() {
    const { authTab } = readState();
    document.documentElement.lang = getLocale();
    document.title = tr('知筑 · 企业 AI 工作台');
    const reg = authTab === 'register';
    $('#app').innerHTML = html`${languageSwitch()}
      <div class="auth-wrap">
        <section class="auth-copy">
          <div class="brand">
            <span class="brand-mark"><i></i><i></i><i></i><i></i></span>知筑
          </div>
          <h1>企业的知识。<br />自己的 AI。</h1>
          <p>从资料到回答，从验证到发布。<br />自己管理，可以连接内网或云端模型。</p>
          <div class="note">服务端存储<br />支持内网与云端模型，无自动云端回退</div>
        </section>
        <section class="auth-form">
          <div class="tab-row">
            ${button(tr('登录'), 'loginTab', !reg ? 'active' : '')}${button(
              tr('创建账号'),
              'registerTab',
              reg ? 'active' : '',
            )}
          </div>
          <h2>${reg ? tr('建立你的企业空间') : tr('登录知筑')}</h2>${waitingPage() ? `<p class="muted">${tr('登录后会打开你刚才要看的页面。')}</p>` : ''}
          <form data-form="${reg ? 'register' : 'login'}">
            ${reg
              ? field(tr('你的姓名'), 'name', '', 'text', 'required maxlength="80"')
              : ''}${field(
              reg ? tr('邮箱') : tr('账号或邮箱'),
              'email',
              '',
              reg ? 'email' : 'text',
              'required autocomplete="username"',
            )}${field(
              tr('密码'),
              'password',
              '',
              'password',
              'required ' +
                (reg ? 'minlength="10" ' : '') +
                'maxlength="128" autocomplete="' +
                (reg ? 'new-password' : 'current-password') +
                '"',
            )}${reg
              ? field(
                  tr('公司名称（有邀请码时可不填）'),
                  'company',
                  '',
                  'text',
                  'maxlength="100"',
                ) +
                field(tr('邀请码（加入已有公司时填写）'), 'invite', '', 'text', 'maxlength="100"')
              : ''}<button class="primary">${reg ? tr('创建账号并进入') : tr('登录')}</button>
            <p class="muted">
              ${reg
                ? tr('密码至少 10 个字符。此试用版不发送邮箱验证码。')
                : tr('账号和资料保存在知筑服务器的数据目录中。')}
            </p>
          </form><p><a href="/setup">${({ja:'初めての設定ガイド',en:'First-time setup'})[getLocale()]||'首次使用向导'}</a></p><p><a href="/sso">${({ja:'企業SSOログイン',en:'Company SSO sign-in'})[getLocale()]||'企业SSO登录'}</a></p>
        </section>
      </div>`;
  }
  return { renderAuth };
}
