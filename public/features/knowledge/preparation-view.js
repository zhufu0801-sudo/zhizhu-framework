import {getLocale, translateMessage} from '../../i18n.js';
import { esc, button } from '../../ui/primitives.js';
const L=(zh,ja,en)=>getLocale()==='ja'?ja:getLocale()==='en'?(en??translateMessage(zh,'en')):zh;
function summaryLabel(s) {
  if (!s) return L('尚未整理摘要', '要約未作成');
  if (['queued', 'running'].includes(s.job?.state)) return L('摘要生成中', '要約生成中') + (s.job.progress ? ` · ${s.job.progress.completed}/${s.job.progress.total}` : '');
  if (s.job?.state === 'failed') return L('摘要生成失败，可打开检查并重试', '要約生成失敗。開いて確認・再試行');
  if (s.job?.state === 'cancelled') return L('摘要任务已取消，可打开重新整理', '要約タスク取消済み。開いて再生成できます');
  if (s.status === 'empty') return L('摘要尚未生成正文', '要約本文は未作成');
  if (s.status === 'stale') return L('来源已变化，摘要需更新', '出典変更あり。要約の更新が必要');
  if (s.status === 'reviewed') return s.released && s.publishedValid ? L('摘要已随助手发布', '要約は公開済み') : L('摘要已审核，待助手发布', '要約承認済み。公開待ち');
  return L('摘要待人工审核', '要約は確認待ち');
}
export function preparationPanel(data, tenant, assistant) {
  const retrieval = !data.index.enabled ? L('关键词检索可用；向量检索尚未启用', 'キーワード検索が利用可能。ベクトル検索は未設定') : data.index.state === 'ready' ? L('向量索引已就绪', 'ベクトル索引は準備完了') : L('向量索引尚未就绪，请查看上方状态', 'ベクトル索引は未準備。上の状態を確認');
  return `<details class="preparation" open><summary>${L('资料整理与 AI 读取准备', '資料整理と AI 検索の準備')}</summary>
    <p>${L('原文入库 → 检索片段 → 摘要 Wiki 草稿 → 人工核对 → 验收发布', '原文保存 → 検索チャンク → 要約 Wiki 下書き → 人による確認 → 検証・公開')}</p>
    <p class="muted">${retrieval}。${L('摘要可选；原文与摘要分别保存。状态不代表内容已经核实。', '要約は任意。原文とは別に保存します。状態は内容の正確性を保証しません。')}</p>
    ${data.documents.map(d => `<div class="preparation-row"><div><strong>${esc(d.name)}</strong><p>v${d.version} · ${d.chunkCount} ${L('个检索片段', 'チャンク')} · ${d.published ? L('当前原文已发布', '現在の原文は公開済み') : L('当前原文待发布', '現在の原文は公開待ち')}${d.expired ? ' · ' + L('资料已过期', '資料は期限切れ') : ''}</p><p>${summaryLabel(d.summary)}</p>${!d.summaryAvailable && !d.expired ? `<p>${L('超过摘要来源上限，请按主题拆分资料。', '要約の入力上限を超えています。テーマ別に資料を分割してください。')}</p>` : ''}</div><div class="inline">
    ${button(L('查看检索片段', 'チャンクを確認'), 'previewChunks', '', `data-id="${d.id}"`)}
    ${d.summary ? `<a class="button" href="/wiki?workspace=${encodeURIComponent(tenant)}&assistant=${encodeURIComponent(assistant)}&page=${encodeURIComponent(d.summary.id)}&lang=${getLocale()}">${L('打开摘要 Wiki', '要約 Wiki を開く')}</a>` : d.summaryAvailable ? button(L('生成摘要 Wiki 草稿', '要約 Wiki 下書きを生成'), 'prepareSummary', '', `data-id="${d.id}"`) : ''}</div></div>`).join('') || `<p>${L('导入资料并确认保存后，会在这里显示准备状态。', '資料の取り込みを確認して保存すると、状態が表示されます。')}</p>`}
    <p class="muted">${L('页码/工作表仅在原文中可识别时显示；原文行号指提取并核对后的文字。表格片段不能替代完整台账统计。', 'ページ・シートは原文から識別できる場合のみ表示。行番号は抽出・確認済みテキスト内の位置です。表の断片では台帳全体の集計はできません。')}</p></details>`;
}
export function chunkPreview(data) {
  return `<p>${esc(data.name)} · v${data.version} · ${data.chunks.length} ${L('个片段；以下显示前 30 个', 'チャンク。先頭30件を表示')}</p><p>${L('请核对片段是否保留了条件、单位、表头和上下文。', '条件・単位・表の見出し・文脈が保持されているか確認してください。')}</p>` + data.chunks.slice(0,30).map(c => `<details class="source"><summary>#${c.index} · ${esc(c.location.label)}</summary><pre>${esc(c.text)}</pre></details>`).join('');
}
