import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
export const SCHEMA_VERSION=27;
export function openDB(dir) {
  fs.mkdirSync(dir, { recursive: true });
  const db = new DatabaseSync(path.join(dir, 'zhizhu.sqlite'));
  if(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='schema_migrations'").get()){
    const version=db.prepare('SELECT MAX(version) AS version FROM schema_migrations').get().version||0;
    if(version>SCHEMA_VERSION){db.close();throw Error('数据库来自更新版本，禁止使用旧程序打开；请使用匹配版本或升级前备份');}
  }
  db.exec(`PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;
CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY,email TEXT UNIQUE NOT NULL,password TEXT NOT NULL,name TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS tenants(id TEXT PRIMARY KEY,name TEXT NOT NULL,model TEXT NOT NULL DEFAULT '{}');
CREATE TABLE IF NOT EXISTS members(tenant TEXT NOT NULL,user TEXT NOT NULL,role TEXT NOT NULL,PRIMARY KEY(tenant,user));
CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY,user TEXT NOT NULL,expires INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS invites(token TEXT PRIMARY KEY,tenant TEXT NOT NULL,role TEXT NOT NULL,expires INTEGER NOT NULL,used INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS assistants(id TEXT PRIMARY KEY,tenant TEXT NOT NULL,name TEXT NOT NULL,config TEXT NOT NULL,revision INTEGER NOT NULL DEFAULT 1,release TEXT,deleted INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS docs(id TEXT PRIMARY KEY,tenant TEXT NOT NULL,assistant TEXT NOT NULL,name TEXT NOT NULL,category TEXT NOT NULL,access TEXT NOT NULL,text TEXT NOT NULL,version INTEGER NOT NULL,deleted INTEGER NOT NULL DEFAULT 0,updated TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS releases(id TEXT PRIMARY KEY,tenant TEXT NOT NULL,assistant TEXT NOT NULL,version INTEGER NOT NULL,snapshot TEXT NOT NULL,created TEXT NOT NULL,note TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS audits(id TEXT PRIMARY KEY,tenant TEXT NOT NULL,user TEXT NOT NULL,action TEXT NOT NULL,created TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS chats(id TEXT PRIMARY KEY,tenant TEXT NOT NULL,user TEXT NOT NULL,assistant TEXT NOT NULL,question TEXT NOT NULL,answer TEXT NOT NULL,sources TEXT NOT NULL,mode TEXT NOT NULL,tokens INTEGER NOT NULL,elapsed INTEGER NOT NULL,feedback TEXT NOT NULL DEFAULT '',created TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS tests(id TEXT PRIMARY KEY,tenant TEXT NOT NULL,assistant TEXT NOT NULL,question TEXT NOT NULL,expected TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS doc_policies(tenant TEXT,doc TEXT,expires TEXT NOT NULL,PRIMARY KEY(tenant,doc));
CREATE TABLE IF NOT EXISTS doc_authority(tenant TEXT NOT NULL,doc TEXT NOT NULL,level TEXT NOT NULL,PRIMARY KEY(tenant,doc));
CREATE TABLE IF NOT EXISTS company_glossary(tenant TEXT PRIMARY KEY,text TEXT NOT NULL,updated TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS docs_scope ON docs(tenant,assistant,deleted);
CREATE INDEX IF NOT EXISTS assistants_scope ON assistants(tenant,deleted);
CREATE INDEX IF NOT EXISTS audit_scope ON audits(tenant,created);
CREATE INDEX IF NOT EXISTS chat_scope ON chats(tenant,user,created);
CREATE INDEX IF NOT EXISTS chat_history_scope ON chats(tenant,assistant,user,created,id);
`);
  return db;
}
export function transaction(db, fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const r = fn();
    db.exec('COMMIT');
    return r;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}
// Cache compiled statements only, never result rows or authorization decisions.
export function queries(db, capacity = 256) {
  const statements=new Map();
  function statement(sql) {
    let value=statements.get(sql);
    if(value)statements.delete(sql);
    else value=db.prepare(sql);
    statements.set(sql,value);
    if(statements.size>capacity)statements.delete(statements.keys().next().value);
    return value;
  }
  return {get:(sql,...p)=>statement(sql).get(...p),all:(sql,...p)=>statement(sql).all(...p),run:(sql,...p)=>statement(sql).run(...p)};
}
