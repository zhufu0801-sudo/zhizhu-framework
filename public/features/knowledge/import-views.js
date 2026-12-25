import { t, html, getLocale } from '../../i18n.js';
import { esc, button } from '../../ui/primitives.js';
export function importList(jobs) {
  const labels = {
    queued: '等待解析',
    processing: '正在解析',
    review: '待确认',
    failed: '解析失败',
    completed: '已保存',
    cancelled: '已取消',
  };
  return html`<h3>导入任务</h3>
    <p>任务保存在本机；页面关闭不影响处理。解析成功后请预览并确认保存。</p>
    ${button(t('刷新任务'), 'refreshImports')}${jobs.length
      ? jobs
          .map(
            (j) =>
              '<div class="doc-row"><div><strong>' +
              esc(j.name) +
              '</strong><p>' +
              esc(t(labels[j.state])) +
              ' · ' +
              j.attempts +
              '/3' + (/\.(txt|md|csv|json)$/i.test(j.name) ? ' · ' + esc(j.encoding || 'utf-8') : '') + '</p><p>' +
              esc(t(j.error || '')) +
              '</p></div><div class="inline">' +
              (j.state === 'review'
                ? button(t('预览并保存'), 'previewImport', '', 'data-id="' + j.id + '"')
                : '') +
              (j.state === 'failed'
                ? button(t('重试'), 'retryImport', '', 'data-id="' + j.id + '"')
                : '') +
              (!['completed', 'cancelled'].includes(j.state)
                ? button(t('取消任务'), 'cancelImport', '', 'data-id="' + j.id + '"')
                : '') +
              '</div></div>',
          )
          .join('')
      : '<p>' + esc(t('暂无导入任务')) + '</p>'}`;
}
export function importPreview(j, documents = []) {
  return html`<p>请检查正文、名称和可见范围，确认后加入草稿知识库。</p>
    ${/\.(txt|md|csv|json)$/i.test(j.name) ? '<p>' + esc(t('文字编码')) + '：' + esc(j.encoding || 'utf-8') + '</p>' : ''}
    ${/\.docx$/i.test(j.name) ? '<p class="note">' + esc(t('Word 标题和表格按提取结构显示；表头候选、合并单元格及列表原编号请对照原文件核对，图片文字不自动识别。')) + '</p>' : ''}
    ${j.duplicate
      ? '<p class="note">' + esc(t('已有相同正文，不能重复导入')) + '</p>'
      : ''}${j.sameName
      ? '<p class="note">' + esc(t('已有同名资料，请修改名称或在原资料中更新')) + '</p>'
      : ''}
    <form data-form="commitImport" data-duplicate="${!!j.duplicate}">
      <label>${t('保存方式')}<select name="targetDocId"><option value="">${t('新增资料')}</option>${documents.filter(d=>!d.id.startsWith('wiki:')&&!d.id.startsWith('structure:')).map(d=>'<option value="'+esc(d.id)+'">'+esc(t('更新原资料'))+' · '+esc(d.name)+' · v'+d.version+'</option>').join('')}</select></label>
      <input type="hidden" name="targetVersion" value=""><div id="import-comparison"></div>
      <input type="hidden" name="jobId" value="${esc(j.id)}" /><label
        >资料名称<input name="name" required maxlength="100" value="${esc(j.name)}" /></label
      ><label>分类<input name="category" maxlength="80" value="${esc(t('未分类'))}" /></label
      ><label
        >可见范围<select name="access">
          <option value="admin">仅管理员 / 编辑者</option>
          <option value="all">全体成员</option>
        </select></label
      ><label>正文预览<textarea name="text" rows="12" maxlength="600000" required>${esc(j.text)}</textarea></label>
      <p>请在保存前修正识别结果，尤其是数字、否定和表格；不会自动发布。</p>
      ${(j.sensitiveFindings||[]).length?'<p role="alert">'+esc(t('发现疑似敏感信息：'))+(j.sensitiveFindings||[]).map(f=>esc(f.kind)+' × '+f.count+' ('+esc(t('行'))+' '+f.line+')').join('、')+'</p>':''}
      <p>${getLocale()==='ja'?'メール・電話・一部の識別番号と認証情報のパターンを確認します。検出なしでも安全性を保証するものではありません。':t('检查邮箱、电话、部分身份号码和凭据模式；未命中不代表没有敏感信息。')}</p>
      <label class="ocr-option"><input type="checkbox" name="confirmSensitive" ${(j.sensitiveFindings||[]).length?'required':''}>${getLocale()==='ja'?'検出された情報を確認し、機密資料として保存する（クラウド送信禁止）':t('已核对检测出的信息，同意按机密资料保存（禁止发送云端）')}</label>
      <label class="ocr-option"><input type="checkbox" name="prepareSummary" ${j.text.length <= 6000 ? 'checked' : ''}>${getLocale()==='ja'?'保存後に要約 Wiki の下書きを生成（回答モデルが必要・人による確認後に公開）':t('保存后生成摘要 Wiki 草稿（需配置回答模型，人工审核后再发布）')}</label>
      ${j.text.length > 6000 ? `<p>${getLocale()==='ja'?'長い資料は分割して要約します。複数回のモデル呼び出しが予算に計上され、Wiki で進捗確認・取消ができます。':t('长资料将分段整理，多次模型调用计入企业预算；可在 Wiki 查看进度或取消。')}</p>` : ''}
      <button class="primary" ${j.duplicate ? 'disabled' : ''}>确认保存</button>
    </form>`;
}
export function updateImportTarget(form, documents, resetMetadata = true) {
  const target=documents.find(d=>d.id===form.elements.targetDocId.value),panel=form.querySelector('#import-comparison');
  form.elements.targetVersion.value=target?.version || '';
  form.elements.prepareSummary.disabled=!!target;
  if(target)form.elements.prepareSummary.checked=false;
  form.querySelector('button.primary').disabled=!target&&form.dataset.duplicate==='true';
  if(!target){panel.innerHTML='';return;}
  if(resetMetadata){form.elements.name.value=target.name;form.elements.category.value=target.category;form.elements.access.value=target.access;}
  const next=form.elements.text.value;
  let start=0;while(start<target.text.length&&start<next.length&&target.text[start]===next[start])start++;
  const line=target.text.slice(0,start).split('\n').length;
  panel.innerHTML='<p class="note">'+esc(t('更新将保留资料ID、密级、部门范围和有效期；旧摘要需要重新生成与审核，员工正文需重新发布后更新。'))+'</p><p>v'+target.version+' → v'+(target.version+1)+' · '+target.text.length+' → '+next.length+' '+esc(t('字符'))+' · '+esc(t('首个差异所在原文行'))+' '+line+'</p><details><summary>'+esc(t('查看更新前的正文'))+'</summary><textarea readonly rows="8" aria-label="'+esc(t('更新前的正文'))+'">'+esc(target.text)+'</textarea></details><label class="ocr-option"><input type="checkbox" name="confirmUpdate" required>'+esc(t('我已对照原资料核对新文件，确认更新这个版本'))+'</label>';
}
