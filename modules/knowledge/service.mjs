import { approvedSkills } from '../skills/service.mjs';
import { id, localDay } from '../core/values.mjs';
import {dataDocuments} from '../data/service.mjs';
import {standardDocuments} from './standard.mjs';
import { wikiDocuments } from '../wiki/sources.mjs';
import { structuredDocuments } from './structure.mjs';
import { langOf } from './bilingual.mjs';
export function createKnowledgeService({ all, get }) {
  function docs(t, a) {
    return all(
      "SELECT d.*,COALESCE(p.expires,'') AS expires FROM docs d LEFT JOIN doc_policies p ON p.tenant=d.tenant AND p.doc=d.id WHERE d.tenant=? AND d.assistant=? AND d.deleted=0 ORDER BY d.updated DESC",
      t,
      a,
    ).map((d) => ({
      ...d,
      origin: (() => {const row=get('SELECT body FROM knowledge_origins WHERE tenant=? AND doc=?',t,d.id);return row?JSON.parse(row.body):undefined;})(),
      // D8: the language of the text, and which document it translates (or which translate it).
      ...(() => { try { const own = get('SELECT * FROM doc_translations WHERE tenant=? AND doc=?', t, d.id); const orig = own && get('SELECT id,name,version FROM docs WHERE id=? AND tenant=? AND deleted=0', own.original, t);
        return { lang: langOf(d.text), translationOf: orig ? { id: orig.id, name: orig.name, stale: orig.version > own.source_version } : null,
          translations: all('SELECT t.doc,t.lang,t.source_version,x.name FROM doc_translations t JOIN docs x ON x.id=t.doc AND x.tenant=t.tenant AND x.deleted=0 WHERE t.tenant=? AND t.original=?', t, d.id).map((x) => ({ id: x.doc, name: x.name, lang: x.lang, stale: d.version > x.source_version })) }; } catch { return { lang: langOf(d.text) }; } })(),
      // D2: replaced by a newer document (kept on file, no longer used in answers).
      replacedBy: (() => { try { const r = get('SELECT s.by_doc,s.at,d.name FROM doc_supersedes s JOIN docs d ON d.id=s.by_doc AND d.tenant=s.tenant WHERE s.tenant=? AND s.doc=?', t, d.id); return r ? { id: r.by_doc, name: r.name, at: r.at } : null; } catch { return null; } })(),
      departmentRestricted: !!get(
        'SELECT restricted FROM doc_scope WHERE tenant=? AND doc=?',
        t,
        d.id,
      )?.restricted,
      departments: all(
        'SELECT department FROM doc_departments WHERE tenant=? AND doc=?',
        t,
        d.id,
      ).map((x) => x.department),
      classification:
        get('SELECT level FROM doc_classifications WHERE tenant=? AND doc=?', t, d.id)?.level ||
        'internal',
      // How far it may be relied on (official / reference / review), set on the quality page; '' = not marked.
      authority: get('SELECT level FROM doc_authority WHERE tenant=? AND doc=?', t, d.id)?.level || '',
    }));
  }
  function snapshot(t, a) {
    // Approved skills belong to the draft like its settings do: they are tested and published with it.
    const skills = approvedSkills(all, t, a.id);
    return {
      ...(skills.length ? { skills } : {}),
      config: JSON.parse(a.config),
      revision: a.revision,
      docs: docs(t, a.id)
        .filter((d) => !d.expires || d.expires >= localDay())
        .map(
          ({
            id,
            name,
            category,
            access,
            text,
            version,
            expires,
            departmentRestricted,
            departments,
            classification,
            origin,
            authority,
          }) => ({
            id,
            name,
            category,
            access,
            text,
            version,
            departmentRestricted,
            departments,
            classification,
            origin,
            ...(authority ? { authority } : {}),
            ...(expires ? { expires } : {}),
          }),
        )
        .concat(wikiDocuments({ get, all }, t, a.id), structuredDocuments({get,all},t,a.id),dataDocuments({get,all},t,a.id),standardDocuments({get,all},t,a.id)),
    };
  }
  return { docs, snapshot };
}
