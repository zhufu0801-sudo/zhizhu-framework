export function installWikiSchema(db) {
  db.exec("CREATE TABLE IF NOT EXISTS wiki_job_progress(job TEXT PRIMARY KEY,body TEXT NOT NULL)");
  db.exec('CREATE TABLE IF NOT EXISTS wiki_source_summaries(tenant TEXT NOT NULL,assistant TEXT NOT NULL,doc TEXT NOT NULL,page TEXT NOT NULL,PRIMARY KEY(tenant,assistant,doc))');
  db.exec(`CREATE TABLE IF NOT EXISTS wiki_pages(id TEXT PRIMARY KEY,tenant TEXT NOT NULL,assistant TEXT NOT NULL,title TEXT NOT NULL,body TEXT NOT NULL DEFAULT '',deps TEXT NOT NULL DEFAULT '[]',revision INTEGER NOT NULL DEFAULT 1,published INTEGER,archived INTEGER NOT NULL DEFAULT 0,updated TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS wiki_versions(page TEXT NOT NULL,tenant TEXT NOT NULL,assistant TEXT NOT NULL,version INTEGER NOT NULL,snapshot TEXT NOT NULL,created TEXT NOT NULL,PRIMARY KEY(page,version));
 CREATE TABLE IF NOT EXISTS wiki_jobs(id TEXT PRIMARY KEY,tenant TEXT NOT NULL,assistant TEXT NOT NULL,page TEXT NOT NULL,actor TEXT NOT NULL,revision INTEGER NOT NULL,source_ids TEXT NOT NULL,state TEXT NOT NULL,error TEXT NOT NULL DEFAULT '',created TEXT NOT NULL,updated TEXT NOT NULL);
 CREATE INDEX IF NOT EXISTS wiki_scope ON wiki_pages(tenant,assistant,archived);
 CREATE INDEX IF NOT EXISTS wiki_job_scope ON wiki_jobs(tenant,assistant,state);`);
  const columns = db
    .prepare('PRAGMA table_info(wiki_pages)')
    .all()
    .map((x) => x.name);
  for (const [name, type] of [
    ['auto_refresh', 'INTEGER NOT NULL DEFAULT 0'],
    ['maintainer', "TEXT NOT NULL DEFAULT ''"],
    ['last_sources', "TEXT NOT NULL DEFAULT ''"],
    ['manual', 'INTEGER NOT NULL DEFAULT 0'],
  ])
    if (!columns.includes(name)) db.exec(`ALTER TABLE wiki_pages ADD COLUMN ${name} ${type}`);
}
export function installWikiIndexTriggers(db) {
  for (const event of ['INSERT', 'UPDATE', 'DELETE']) {
    const p = event === 'DELETE' ? 'OLD' : 'NEW';
    db.exec(`DROP TRIGGER IF EXISTS wiki_index_${event.toLowerCase()}; CREATE TRIGGER wiki_index_${event.toLowerCase()} AFTER ${event === 'UPDATE' ? 'UPDATE OF published,archived' : event} ON wiki_pages BEGIN
 DELETE FROM vector_chunks WHERE tenant=${p}.tenant AND assistant=${p}.assistant AND doc='wiki:'||${p}.id ${event==='DELETE'?'':`AND ${p}.archived=1`};
 INSERT INTO vector_state(tenant,assistant) SELECT ${p}.tenant,${p}.assistant WHERE EXISTS(SELECT 1 FROM embedding_configs WHERE tenant=${p}.tenant AND enabled=1) ON CONFLICT(tenant,assistant) DO UPDATE SET generation=generation+1,state='queued',error=''; END;`);
  }
}
