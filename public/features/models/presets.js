// Common model services, filled in with one click. Shared by the model page, the getting-started wizard
// and the server (which builds the full configuration from a preset). The API key is never part of a
// preset: the company always types it itself.
// No imports: the server loads this file as it is.
export const MODEL_PRESETS = Object.freeze([
  {
    id: 'deepseek', label: 'DeepSeek（云端）', needsKey: true, recommended: true,
    note: { 'zh-CN': '便宜、中文好。去 platform.deepseek.com 创建密钥。', ja: '安価で中国語に強いモデル。platform.deepseek.com でキーを作成します。', en: 'Low cost and strong in Chinese. Create a key at platform.deepseek.com.' },
    // 8192 output tokens: the model's thinking shares this cap with the answer, and at 4096 a summary of a Wiki
    // page (and the Wiki draft itself) was cut off before it finished.
    values: { mode: 'cloud', protocol: 'compatible', baseUrl: 'https://api.deepseek.com', model: 'deepseek-flash', contextTokens: 131072, outputTokens: 8192, timeoutSeconds: 180, tokenParameter: 'max_tokens', temperatureMode: 'auto' },
  },
  {
    id: 'ollama', label: '本机 Ollama', needsKey: false, local: true,
    note: { 'zh-CN': '数据不出公司。需要这台电脑上已经装好 Ollama 并下载了模型。', ja: 'データは社外に出ません。この PC に Ollama とモデルが必要です。', en: 'Data stays in the company. Needs Ollama and a downloaded model on this computer.' },
    values: { mode: 'local', protocol: 'ollama', baseUrl: 'http://127.0.0.1:11434', model: '', contextTokens: 32768, outputTokens: 4096, timeoutSeconds: 180, tokenParameter: 'max_tokens', temperatureMode: 'auto' },
  },
  {
    id: 'openai', label: 'OpenAI（云端）', needsKey: true, needsModel: true,
    note: { 'zh-CN': '需要 OpenAI 的 API 密钥，并填写要用的模型名。', ja: 'OpenAI の API キーと、使うモデル名が必要です。', en: 'Needs an OpenAI API key and the name of the model to use.' },
    values: { mode: 'cloud', protocol: 'responses', baseUrl: 'https://api.openai.com/v1', model: '', contextTokens: 131072, outputTokens: 4096, timeoutSeconds: 180, tokenParameter: 'max_completion_tokens', temperatureMode: 'omit' },
  },
]);
export const EMBEDDING_PRESETS = Object.freeze([
  { id: 'ollama-qwen3', label: '本机 Ollama · qwen3-embedding:0.6b', values: { enabled: 'true', mode: 'local', protocol: 'ollama', baseUrl: 'http://127.0.0.1:11434', model: 'qwen3-embedding:0.6b' } },
]);
// Model names offered in the name field's suggestions.
export const KNOWN_MODELS = Object.freeze(['deepseek-flash', 'deepseek-r1:8b', 'qwen3:8b']);
export const presetById = (id) => MODEL_PRESETS.find((p) => p.id === id);
