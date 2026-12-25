import { t as tr, html, getLocale, languageSwitch } from '../../i18n.js';
import { $, esc, button, field, sceneLabel, time } from '../../ui/primitives.js';
const L3 = (zh, ja, en) => (getLocale() === 'ja' ? ja : getLocale() === 'en' ? en : zh);
export function createKnowledgeViews(readState) {
  // D2: which newer document takes this one's place.
  function supersedeForm(id) {
    const { current } = readState();
    const doc = current.docs.find((d) => d.id === id), others = current.docs.filter((d) => d.id !== id && !d.replacedBy && !String(d.id).includes(':'));
    return `<form data-form="supersede"><input type="hidden" name="id" value="${esc(id)}">
      <p>${esc(L3('「' + doc.name + '」被哪份新资料取代？', '「' + doc.name + '」を置き換える新しい資料は？', 'Which newer document replaces “' + doc.name + '”?'))}</p>
      ${others.length ? `<label>${L3('新资料', '新しい資料', 'Newer document')}<select name="by" required>${others.map((d) => `<option value="${esc(d.id)}">${esc(d.name)} · v${d.version}</option>`).join('')}</select></label>` : `<p class="notice">${L3('先新增或导入新资料，再回来选择。', '先に新しい資料を追加・取り込みしてから選んでください。', 'Add or import the newer document first.')}</p>`}
      <p class="muted">${L3('取代后，旧资料立即不再用于任何回答（包括已发布版本），但保留可查，也可以随时恢复。旧资料的负责人会收到通知。', '置き換えると、古い資料は公開版を含むすべての回答で直ちに使われなくなります。資料は保管され、いつでも戻せます。担当者に通知します。', 'Once replaced, the old document is no longer used in any answer, including published versions; it is kept and can be put back. Its owner is told.')}</p>
      ${others.length ? `<button class="primary">${L3('确认取代', '置き換える', 'Replace')}</button>` : ''}</form>`;
  }
  // D8: the document's language and its translations.
  const LANGN = { 'zh-CN': () => L3('中文', '中国語', 'Chinese'), ja: () => L3('日文', '日本語', 'Japanese'), en: () => L3('英文', '英語', 'English') };
  function translationHtml(d) {
    if (String(d.id).includes(':')) return '';
    const stale = L3('待更新', '要更新', 'to update');
    return `${d.lang ? `<span class="pill">${LANGN[d.lang]()}</span>` : ''}${d.translationOf
      ? `<span class="pill ${d.translationOf.stale ? 'warn' : ''}">${L3('译本：', '翻訳：', 'Translates: ')}${esc(d.translationOf.name)}${d.translationOf.stale ? ' · ' + stale : ''}</span>${d.translationOf.stale ? button(L3('已按原文更新', '原文に合わせて更新済み', 'Brought up to date'), 'translationFresh', 'text-btn', `data-id="${d.id}"`) : ''}${button(L3('取消译本关联', '翻訳の関連付けを解除', 'Unlink'), 'translationUnlink', 'text-btn', `data-id="${d.id}"`)}`
      : button(L3('生成译本…', '翻訳を作成…', 'Translate…'), 'translateDoc', 'text-btn', `data-id="${d.id}"`) + button(L3('标为译本…', '翻訳として関連付け…', 'Mark as a translation…'), 'translationOfDoc', 'text-btn', `data-id="${d.id}"`)}${d.translations?.length ? `<span class="muted small">${L3('译本：', '翻訳：', 'Translations: ')}${d.translations.map((x) => esc(x.name) + (x.stale ? '（' + stale + '）' : '')).join('、')}</span>` : ''}`;
  }
  function translateForm(id) {
    const { current } = readState();
    const doc = current.docs.find((d) => d.id === id);
    const langs = ['zh-CN', 'ja', 'en'].filter((l) => l !== doc.lang);
    return `<form data-form="translate"><input type="hidden" name="id" value="${esc(id)}"><p>${esc(L3('用模型把「' + doc.name + '」翻译成：', '「' + doc.name + '」をモデルで翻訳：', 'Translate “' + doc.name + '” with the model into:'))}</p>
      <label>${L3('语言', '言語', 'Language')}<select name="lang">${langs.map((l) => `<option value="${l}">${LANGN[l]()}</option>`).join('')}</select></label>
      <p class="muted">${L3('生成一份新资料，标明是机器翻译、以原文为准，并和原文关联：原文改了，译本会标“待更新”并通知你们。机密资料（仅内网发送）不会发到云端模型。', '新しい資料として作成し、機械翻訳で原文が優先であることを明記し、原文と関連付けます。原文が変わると翻訳に「要更新」が付き、通知されます。機密資料（社内送信のみ）はクラウドモデルに送りません。', 'Made as a new document marked as machine translation (the original prevails) and linked to the original: when the original changes, it is marked “to update” and you are told. Restricted documents are not sent to cloud models.')}</p>
      <button class="primary">${L3('生成译本', '翻訳を作成', 'Translate')}</button></form>`;
  }
  function translationOfForm(id) {
    const { current } = readState();
    const doc = current.docs.find((d) => d.id === id), others = current.docs.filter((d) => d.id !== id && !String(d.id).includes(':') && !d.translationOf && d.lang !== doc.lang);
    return `<form data-form="translation-of"><input type="hidden" name="id" value="${esc(id)}"><p>${esc(L3('「' + doc.name + '」是哪份资料的译本？', '「' + doc.name + '」はどの資料の翻訳ですか？', 'Which document does “' + doc.name + '” translate?'))}</p>
      ${others.length ? `<label>${L3('原文', '原文', 'Original')}<select name="of">${others.map((d) => `<option value="${esc(d.id)}">${esc(d.name)} · v${d.version}</option>`).join('')}</select></label><button class="primary">${L3('关联', '関連付ける', 'Link')}</button>` : `<p class="notice">${L3('没有其他语言的资料可选。', '別の言語の資料がありません。', 'No document in another language.')}</p>`}</form>`;
  }
  function docsPanel() {
    const { current, docQuery, docScope } = readState();
    const list = current.docs.filter(d=>!d.id.startsWith('structure:')).filter(
      (d) =>
        (!docQuery ||
          (d.name + ' ' + d.text + ' ' + d.category)
            .toLowerCase()
            .includes(docQuery.toLowerCase())) &&
        (docScope === 'all' || d.access === docScope),
    );
    return html`<section class="panel">
      <div class="panel-head">
        <div>
          <h2>企业知识资料</h2>
          <span class="muted">${current.docs.length} 份资料 · 原文存储在本地服务</span>
        </div>
        <div class="section-actions">
          <a href="/knowledge">${getLocale()==='ja'?'概念・関係・外部連携':tr('概念、关系与外部接入')}</a>
          <a href="/folders">${getLocale()==='ja'?'資料フォルダの同期':tr('资料文件夹同步')}</a>
          ${button(tr('＋ 新增资料'), 'newDoc', 'primary')}<label class="file-label"
            >导入文件<input
              id="upload"
              type="file"
              multiple
              accept=".txt,.md,.csv,.json,.pdf,.docx,.xlsx,.png,.jpg,.jpeg"
          /></label>
        </div>
      </div>
      <p class="muted">
        ${tr(
          '支持文本、Office、PDF及PNG/JPEG，单份8MB。扫描页使用本地中日英OCR（最多10页）；请核对识别结果后保存。',
        )}
      </p>
      <label class="ocr-option"><input id="force-ocr" type="checkbox">${getLocale()==='ja'?'PDFの全ページをOCRで読み直す（最大10ページ）':tr('PDF全部页面强制OCR（最多10页，适合混合扫描件）')}</label>
      <label for="import-encoding">TXT / MD / CSV ${tr('文字编码')}<select id="import-encoding">
        <option value="utf-8">UTF-8</option><option value="shift_jis">Shift_JIS / CP932</option><option value="gbk">GBK / CP936</option>
        <option value="utf-16le">UTF-16 LE</option><option value="utf-16be">UTF-16 BE</option>
      </select></label>
      <p class="muted">${tr('上传前选择文字编码；JSON 固定使用 UTF-8。乱码请取消任务后重新选择编码上传，保存前务必核对。')}</p>
      <section id="import-jobs" aria-live="polite"></section>
      <section id="replaced-docs" aria-live="polite"></section>
      <div class="search-row">
        <input
          id="doc-search"
          aria-label="搜索资料"
          placeholder="搜索标题、分类或正文"
          value="${esc(docQuery)}"
        /><select id="doc-scope" aria-label="筛选资料范围">
          <option value="all">全部资料</option>
          <option value="admin" ${docScope === 'admin' ? 'selected' : ''}>
            仅管理员 / 编辑者
          </option></select
        >${button(tr('搜索'), 'searchDocs')}
      </div>
      ${list.length
        ? list
            .map(
              (d) =>
                html`<div class="doc-row">
                  <span class="doc-icon">▤</span>
                  <div>
                    <div class="doc-title">${esc(d.name)}${d.replacedBy ? ` <span class="pill">${esc(L3('已被「' + d.replacedBy.name + '」取代，停用留档', '「' + d.replacedBy.name + '」に置き換え済み（使用停止・保管）', 'Replaced by “' + d.replacedBy.name + '” (kept, not used)'))}</span>` : ''}</div>
                    <span class="muted"
                      >${esc(d.category)} · v${d.version} · ${d.text.length} 字符 ·
                      ${d.access === 'all' ? (d.departmentRestricted ? (getLocale()==='ja'?'許可された部門のメンバー':tr('授权部门成员')) : tr('全体成员')) : tr('管理员 / 编辑者')}
                      ${d.expires
                        ? esc(d.expires) +
                          (d.expires < new Date().toLocaleDateString('sv-SE')
                            ? ' ' + tr('已过期')
                            : '')
                        : ''}</span
                    >
                  </div>
                  <div class="inline">
                    ${button(getLocale()==='ja'?(d.classification==='restricted'?'機密：社内送信のみ':'社内：送信ポリシーに従う'):(d.classification==='restricted'?'机密：仅内网发送':'内部：按发送策略'),'classifyDoc','text-btn',`data-id="${d.id}"`)}
                    ${d.replacedBy ? button(L3('恢复使用', '使用を再開', 'Use again'), 'restoreDoc', 'text-btn', `data-id="${d.id}"`) : button(L3('被新资料取代…', '新しい資料に置き換え…', 'Replaced by…'), 'supersedeDoc', 'text-btn', `data-id="${d.id}"`)}
                    ${translationHtml(d)}
                    ${button(tr('编辑'), 'editDoc', 'text-btn', `data-id="${d.id}"`)}${button(
                      tr('删除'),
                      'deleteDoc',
                      'text-btn',
                      `data-id="${d.id}"`,
                    )}
                  </div>
                </div>`,
            )
            .join('')
        : tr('<div class="empty">没有匹配资料。可以新增或导入文件。</div>')}
      <div class="note">
        正文更新需要发布后才供员工问答使用；删除或收紧访问权限会立即阻止旧版本继续访问该资料。
      </div>
    </section>`;
  }
  return { supersedeForm, docsPanel, translateForm, translationOfForm };
}
