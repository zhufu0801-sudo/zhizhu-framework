import { CHUNK_FORMAT } from '../knowledge/chunks.mjs';
import { transaction } from '../storage/sqlite.mjs';
export function installRagSchema(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS embedding_configs(tenant TEXT PRIMARY KEY,config TEXT NOT NULL,revision TEXT NOT NULL,enabled INTEGER NOT NULL DEFAULT 0);
 CREATE TABLE IF NOT EXISTS vector_state(tenant TEXT NOT NULL,assistant TEXT NOT NULL,generation INTEGER NOT NULL DEFAULT 1,state TEXT NOT NULL DEFAULT 'queued',error TEXT NOT NULL DEFAULT '',dimensions INTEGER NOT NULL DEFAULT 0,chunks INTEGER NOT NULL DEFAULT 0,PRIMARY KEY(tenant,assistant));
 CREATE TABLE IF NOT EXISTS vector_chunks(tenant TEXT NOT NULL,assistant TEXT NOT NULL,doc TEXT NOT NULL,version INTEGER NOT NULL,digest TEXT NOT NULL,revision TEXT NOT NULL,chunk INTEGER NOT NULL,text TEXT NOT NULL,vector TEXT NOT NULL,PRIMARY KEY(tenant,assistant,doc,version,digest,revision,chunk));`);
  const queue = (prefix) =>
    `INSERT INTO vector_state(tenant,assistant) SELECT ${prefix}.tenant,${prefix}.assistant WHERE EXISTS(SELECT 1 FROM embedding_configs WHERE tenant=${prefix}.tenant AND enabled=1) ON CONFLICT(tenant,assistant) DO UPDATE SET generation=generation+1,state='queued',error='';`;
  for (const event of ['INSERT', 'UPDATE', 'DELETE']) {
    const p = event === 'DELETE' ? 'OLD' : 'NEW';
    const erase = event === 'INSERT' ? '' : `DELETE FROM vector_chunks WHERE tenant=${p}.tenant AND assistant=${p}.assistant AND doc=${p}.id${event==='UPDATE'?' AND (NEW.deleted<>OLD.deleted OR NEW.access<>OLD.access)':''};`;
    db.exec(
      `DROP TRIGGER IF EXISTS rag_docs_${event.toLowerCase()}; CREATE TRIGGER rag_docs_${event.toLowerCase()} AFTER ${event} ON docs BEGIN ${erase}${queue(p)} END;`,
    );
  }
  db.exec(
    `DROP TRIGGER IF EXISTS rag_config; CREATE TRIGGER rag_config AFTER UPDATE OF config,deleted ON assistants BEGIN DELETE FROM vector_chunks WHERE tenant=NEW.tenant AND assistant=NEW.id AND NEW.deleted=1;INSERT INTO vector_state(tenant,assistant) SELECT NEW.tenant,NEW.id WHERE EXISTS(SELECT 1 FROM embedding_configs WHERE tenant=NEW.tenant AND enabled=1) ON CONFLICT(tenant,assistant) DO UPDATE SET generation=generation+1,state='queued',error='';END;`,
  );
  db.exec(
    `CREATE TRIGGER IF NOT EXISTS rag_new_assistant AFTER INSERT ON assistants BEGIN INSERT INTO vector_state(tenant,assistant) SELECT NEW.tenant,NEW.id WHERE EXISTS(SELECT 1 FROM embedding_configs WHERE tenant=NEW.tenant AND enabled=1);END;`,
  );
  // A chunker change must never reuse vectors from an older interpretation of the text.
  db.exec('CREATE TABLE IF NOT EXISTS rag_format(id INTEGER PRIMARY KEY CHECK(id=1),format TEXT NOT NULL)');
  if (db.prepare('SELECT format FROM rag_format WHERE id=1').get()?.format !== CHUNK_FORMAT) {
    transaction(db, () => {
      db.exec("DELETE FROM vector_chunks; UPDATE vector_state SET generation=generation+1,state='queued',error='',chunks=0,dimensions=0;");
      db.prepare('INSERT INTO rag_format VALUES(1,?) ON CONFLICT(id) DO UPDATE SET format=excluded.format').run(CHUNK_FORMAT);
    });
  }
  // New releases contain already-indexed draft contents; no invalidation is needed on publication.
  db.exec("UPDATE vector_state SET state='queued' WHERE state='building'");
}
