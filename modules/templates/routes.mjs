import { listTemplates } from '../templates/catalog.mjs';
export function createTemplateRoutes({ edit }) {
  return async function handle({ req, res, url, p, method, body, u, t, m, aid, a, sub, resource }) {
    if (resource === 'templates' && method === 'GET') {
      edit(m);
      return listTemplates();
    }
    return undefined;
  };
}
