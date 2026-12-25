import { modelRequest } from '../models/provider.mjs';
import { fail } from '../core/values.mjs';
export async function embed(config, key, texts, options = {}) {
  if (!Array.isArray(texts) || !texts.length || texts.length > 8) fail(400, '嵌入请求批次无效');
  const ollama = config.protocol === 'ollama';
  const result = await modelRequest(config, key, ollama ? '/api/embed' : '/embeddings', {
    model: config.model,
    input: texts,
    ...(ollama ? { truncate: false } : { encoding_format: 'float' }),
  }, {model:true, signal:options.signal});
  let vectors;
  if (ollama) vectors = result.embeddings;
  else {
    if (!Array.isArray(result.data) || result.data.length !== texts.length)
      fail(502, '嵌入模型返回格式或维度无效');
    const sorted = [...result.data].sort((a, b) => a.index - b.index);
    if (sorted.some((v, i) => v.index !== i)) fail(502, '嵌入模型返回格式或维度无效');
    vectors = sorted.map((x) => x.embedding);
  }
  if (!Array.isArray(vectors) || vectors.length !== texts.length)
    fail(502, '嵌入模型返回格式或维度无效');
  const dimension = vectors[0]?.length;
  if (!Number.isInteger(dimension) || dimension < 1 || dimension > 4096)
    fail(502, '嵌入模型返回格式或维度无效');
  return vectors.map((v) => {
    if (
      !Array.isArray(v) ||
      v.length !== dimension ||
      v.some((x) => typeof x !== 'number' || !Number.isFinite(x))
    )
      fail(502, '嵌入模型返回格式或维度无效');
    const norm = Math.hypot(...v);
    if (!Number.isFinite(norm) || norm < 1e-12) fail(502, '嵌入模型返回格式或维度无效');
    return v.map((x) => x / norm);
  });
}
export { chunks } from '../knowledge/chunks.mjs';
