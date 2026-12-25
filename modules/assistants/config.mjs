import { normalizeRequirementsMetadata } from '../onboarding/requirements.mjs';
import { str, enumOf } from '../core/values.mjs';
import { normalizeBrand, language } from '../branding/config.mjs';
import { glossary } from '../knowledge/quality.mjs';
import { agentConfig } from '../agent/config.mjs';
export function configBody(b) {
  return {
    name: str(b.name, 80),
    scene: str(b.scene || '员工助手', 100),
    mission: str(b.mission, 4000),
    tone: str(b.tone || '专业、友好', 100),
    welcome: str(b.welcome || '你好，请问有什么可以帮你？', 300),
    grounded: b.grounded !== false,
    knowledgeMode: enumOf(b.knowledgeMode || 'rag', ['rag','graphrag','ontology','wiki','combined','auto']),
    ...(b.glossary !== undefined ? { glossary: glossary(b.glossary) } : {}),
    answerLanguage: language(b.answerLanguage ?? 'auto', true),
    brand: normalizeBrand(b.brand),
    ...(b.modelPolicy !== undefined
      ? { modelPolicy: enumOf(b.modelPolicy, ['local-only', 'configured']) }
      : {}),
    ...(b.agent !== undefined ? { agent: agentConfig(b.agent) } : {}),
    ...(b.requirements ? { requirements: normalizeRequirementsMetadata(b.requirements) } : {}),
    ...(b.template
      ? {
          template: {
            id: enumOf(b.template.id, ['product', 'employee', 'support']),
            version: str(b.template.version, 30),
            startingMode: enumOf(b.template.startingMode, ['demo', 'blank']),
          },
        }
      : {}),
  };
}
