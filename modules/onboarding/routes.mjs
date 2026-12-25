import { parseRequirements } from './requirements.mjs';
export function createOnboardingRoutes({ edit, get, all, gateStatus, rag }) {
  return async ({ resource, sub, method, body, t, a, m }) => {
    edit(m);
    if (resource === 'requirements' && method === 'POST') return parseRequirements(body);
    if (sub === 'readiness' && method === 'GET') {
      const config = JSON.parse(a.config),
        model = JSON.parse(get('SELECT model FROM tenants WHERE id=?', t).model),
        gate = gateStatus(t, a);
      const docs = get(
        'SELECT count(*) AS count FROM docs WHERE tenant=? AND assistant=? AND deleted=0',
        t,
        a.id,
      ).count;
      const tests = get(
        'SELECT count(*) AS count FROM tests WHERE tenant=? AND assistant=?',
        t,
        a.id,
      ).count;
      const configured = !!model.baseUrl && !!model.model,
        policyAllowed = config.modelPolicy !== 'local-only' || model.mode === 'local';
      return {
        checks: [
          { key: 'policy', ok: !!config.modelPolicy && (!configured || policyAllowed) },
          { key: 'documents', ok: docs > 0, count: docs },
          {
            key: 'imports',
            ok:
              get(
                "SELECT count(*) AS n FROM import_jobs WHERE tenant=? AND assistant=? AND state NOT IN ('completed','cancelled')",
                t,
                a.id,
              ).n === 0,
          },
          {
            key: 'index',
            ok: !rag.status(t, a.id).enabled || rag.status(t, a.id).state === 'ready',
          },
          { key: 'tests', ok: tests > 0, count: tests },
          { key: 'model', ok: configured && policyAllowed },
          { key: 'evaluation', ok: gate.ready && gate.requiredMode === 'model' },
        ],
        readyForModelTrial:
          !!config.modelPolicy &&
          configured &&
          policyAllowed &&
          gate.ready &&
          gate.requiredMode === 'model',
        materials: config.requirements?.materials || [],
        gate,
        retrieval: rag.status(t, a.id).enabled ? 'hybrid' : 'keyword',
        limitations: ['no-production-certification'],
      };
    }
  };
}
