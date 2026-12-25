// Deterministic editorial checks. No model calls, mutations or semantic truth claims.
export function lintWiki(pages, validSources) {
  const titles = new Map();
  for (const p of pages) {
    const key = p.title.normalize('NFKC').trim().replace(/\s+/gu, ' ').toLowerCase();
    titles.set(key, [...(titles.get(key) || []), p.id]);
  }
  const results = pages.map((p) => {
    const issues = [];
    const add = (code, severity, extra = {}) => issues.push({ code, severity, ...extra });
    let deps;
    try { deps = JSON.parse(p.deps); } catch { deps = null; }
    const validShape = Array.isArray(deps) && deps.length > 0 && deps.length <= 12 &&
      deps.every(d => d && typeof d.id === 'string') && new Set(deps.map(d => d.id)).size === deps.length;
    if (!validShape) add('missing_sources', 'error');
    else if (!validSources(deps)) add('stale_sources', 'error');
    if (!p.body.trim()) add('empty_body', 'warning');
    else {
      const refs = [...p.body.matchAll(/\[(\d+)\]/g)].map(m => Number(m[1]));
      if (!refs.length) add('missing_citations', 'error');
      const invalid = [...new Set(refs.filter(n => n < 1 || !validShape || n > deps.length))];
      if (invalid.length) add('invalid_citations', 'error', { numbers: invalid });
      // A paragraph without a marker may be editorial text: warn, never block approval.
      const lines = p.body.split('\n');
      let start = null, buffer = [];
      const flush = () => {
        if (buffer.length && !/\[\d+\]/.test(buffer.join('\n')))
          add('paragraph_without_citation', 'warning', { line: start + 1 });
        start = null; buffer = [];
      };
      lines.forEach((line, i) => {
        if (!line.trim() || /^\s*#{1,6}\s/.test(line)) flush();
        else { if (start === null) start = i; buffer.push(line); }
      });
      flush();
    }
    const key = p.title.normalize('NFKC').trim().replace(/\s+/gu, ' ').toLowerCase();
    const related = titles.get(key).filter(id => id !== p.id);
    if (related.length) add('duplicate_title', 'warning', { related });
    return { id: p.id, title: p.title, revision: p.revision, issues };
  });
  return {
    checkedAt: new Date().toISOString(),
    checkedPages: results.length,
    issueCount: results.reduce((n, p) => n + p.issues.length, 0),
    pages: results,
  };
}
