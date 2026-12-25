import {SCHEMA_VERSION} from '../modules/storage/sqlite.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import ExcelJS from 'exceljs';
import { createApp } from '../server.mjs';
import { parseRoster } from '../modules/identity/roster-parser.mjs';
import { parseIsolated } from '../modules/knowledge/parsers/parse-service.mjs';
import { createEncryptedBackup, restoreEncryptedBackup } from '../modules/storage/encrypted-backup.mjs';

const password = 'fixture-employee-password';
const csv = rows => Buffer.from('name,email,department,role\r\n' + rows.join('\r\n'));
async function fixture(t, options = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zz-employees-'));
  const app = createApp({ dataDir: dir, ...options });
  await new Promise(r => app.server.listen(0, '127.0.0.1', r));
  const origin = 'http://127.0.0.1:' + app.server.address().port, cookies = {};
  t.after(async () => { await app.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  async function api(who, p, method = 'GET', body, status = 200) {
    const r = await fetch(origin + '/api' + p, { method, headers: { Origin: origin, Cookie: cookies[who] || '', 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    if (r.headers.get('set-cookie')) cookies[who] = r.headers.get('set-cookie').split(';')[0];
    const b = await r.json(); assert.equal(r.status, status, JSON.stringify(b)); return b;
  }
  await api('owner', '/register', 'POST', { email: 'owner@example.test', name: 'Owner', password, company: 'Fictional company' });
  const me = await api('owner', '/me'), tenant = me.workspaces[0].id, base = '/workspaces/' + tenant;
  const dep = await api('owner', base + '/departments', 'POST', { name: '研发部' });
  const preview = (rows, status = 200) => api('owner', base + '/employees/preview', 'POST', { name: 'staff.csv', base64: csv(rows).toString('base64') }, status);
  const confirm = (batch, status = 200) => api('owner', base + '/employees/confirm', 'POST', { batch, confirm: true }, status);
  return { app, dir, origin, api, base, tenant, dep, preview, confirm, owner: me.user.id, cookies };
}
const tokenOf = inv => inv.link.split('=')[1];

test('员工名单：严格CSV/XLSX、公式与重复/畸形输入、300人边界、隔离解析', async () => {
  const rows = await parseIsolated('staff.csv', csv(['"张,三",USER@example.test,研发部,'] ), { roster: true });
  assert.equal(rows[0].name, '张,三'); assert.equal(rows[0].email, 'user@example.test'); assert.equal(rows[0].role, 'member');
  for (const line of ['A,a@example.test,研发部,owner', 'A,wrong,研发部,member', '"bad,a@example.test,研发部,member', 'A,a@example.test,研发部,member,extra']) {
    await assert.rejects(parseRoster('staff.csv', csv([line])));
  }
  await assert.rejects(parseRoster('staff.csv', csv(['A,a@example.test,研发部,', 'B,A@example.test,研发部,'])), /重复/);
  const many = Array.from({ length: 300 }, (_, i) => `Person${i},p${i}@example.test,研发部,member`);
  assert.equal((await parseRoster('staff.csv', csv(many))).length, 300);
  await assert.rejects(parseRoster('staff.csv', csv([...many, 'Extra,extra@example.test,研发部,member'])), /300/);
  const book = new ExcelJS.Workbook(), sheet = book.addWorksheet('员工');
  sheet.addRow(['氏名','メール','部門','役割']); sheet.addRow(['田中','tanaka@example.test','研发部','member']);
  assert.equal((await parseIsolated('staff.xlsx', Buffer.from(await book.xlsx.writeBuffer()), { roster: true }))[0].name, '田中');
  sheet.getCell('A2').value = { formula: '"bad"', result: 'bad' };
  await assert.rejects(parseRoster('staff.xlsx', Buffer.from(await book.xlsx.writeBuffer())), /公式/);
});

test('名单预检不开户；确认幂等；邮箱绑定激活、单次使用及部门权限', async t => {
  const f = await fixture(t), { api, base, app } = f;
  const p = await f.preview(['张三,zhang@example.test,研发部,member']);
  assert.equal(app.db.prepare('SELECT COUNT(*) n FROM users').get().n, 1);
  const result = await f.confirm(p.batch), again = await f.confirm(p.batch);
  assert.deepEqual(again.invitations, result.invitations);
  const inv = result.invitations[0], token = tokenOf(inv);
  assert.equal(app.db.prepare('SELECT secret FROM employee_invites').get().secret.includes(token), false);
  await api('owner','/employee-activation/accept','POST',{ token, password },403);
  await api('new','/employee-activation/accept','POST',{ token, password });
  const me = await api('new','/me'); assert.equal(me.user.email, 'zhang@example.test'); assert.equal(me.workspaces[0].role,'member');
  assert.equal(app.db.prepare('SELECT department FROM department_members WHERE user=?').get(me.user.id).department, f.dep.id);
  await api('new',base+'/employees','GET',undefined,403);
  await api('new','/employee-activation/accept','POST',{token,password},400);
  assert.equal(app.db.prepare('SELECT secret FROM employee_invites').get().secret,'');
  const skipped = await f.preview(['Changed,zhang@example.test,研发部,editor']);
  assert.equal(skipped.rows[0].action,'member'); assert.equal((await f.confirm(skipped.batch)).invitations.length,0);
  assert.equal((await api('new','/me')).workspaces[0].role,'member');
});

test('已有邮箱必须登录；不会重置密码或混入SSO企业；跨租户资源不可访问', async t => {
  const f = await fixture(t), {api,base} = f;
  await api('existing','/register','POST',{email:'existing@example.test',password,name:'Existing',company:'Other'});
  const inv = (await f.confirm((await f.preview(['Existing,existing@example.test,研发部,member'])).batch)).invitations[0], token = tokenOf(inv);
  await api('anon','/employee-activation/accept','POST',{token,password:'new-override-password'},401);
  await api('existing',base+'/employees','GET',undefined,403);
  await api('existing','/employee-activation/accept','POST',{token,password:'ignored'});
  await api('fresh','/login','POST',{email:'existing@example.test',password});
  assert.equal((await api('fresh','/me')).workspaces.length,2);
});

test('预览后部门变动需重审；待激活去重；撤销/过期/部门停用/邀请人降权均失效', async t => {
  const f = await fixture(t), {api,base,app} = f;
  await f.preview(['A,a@example.test,不存在,member'],400);
  const p = await f.preview(['A,a@example.test,研发部,member']);
  await api('owner',base+'/departments/'+f.dep.id,'PUT',{revision:1,users:[]});
  await f.confirm(p.batch,409);
  const invs = (await f.confirm((await f.preview(['A,a@example.test,研发部,member','B,b@example.test,研发部,member','C,c@example.test,研发部,member','D,d@example.test,研发部,member'])).batch)).invitations;
  assert.equal((await f.preview(['A,a@example.test,研发部,member'])).rows[0].action,'invited');
  await api('owner',base+'/employees/'+invs[0].id,'DELETE',{});
  await api('anon','/employee-activation/info','POST',{token:tokenOf(invs[0])},400);
  app.db.prepare('UPDATE employee_invites SET expires=0 WHERE id=?').run(invs[1].id);
  await api('anon','/employee-activation/info','POST',{token:tokenOf(invs[1])},400);
  app.db.prepare("UPDATE members SET role='editor' WHERE user=?").run(f.owner);
  await api('anon','/employee-activation/info','POST',{token:tokenOf(invs[2])},409);
  app.db.prepare("UPDATE members SET role='owner' WHERE user=?").run(f.owner);
  await api('owner',base+'/departments/'+f.dep.id,'DELETE',{revision:2});
  await api('anon','/employee-activation/accept','POST',{token:tokenOf(invs[3]),password},409);
});

test('SMTP失败保留邀请且显式重试；发送幂等；恢复备份撤销邀请和预览', async t => {
  let count=0; const messages=[];
  const f = await fixture(t,{accountOrigin:'https://company.example.test',sendMail:async m=>{count++;if(count===1)throw Error('private smtp detail');messages.push(m);}});
  const p = await f.preview(['A,a@example.test,研发部,member']), inv = (await f.confirm(p.batch)).invitations[0];
  const send = f.base+'/employees/'+inv.id+'/send';
  assert.equal((await f.api('owner',send,'POST',{})).delivery,'failed');
  await f.api('owner',send,'POST',{},409);
  assert.equal((await f.api('owner',send,'POST',{retry:true})).delivery,'sent');
  await f.api('owner',send,'POST',{}); assert.equal(count,2);
  assert.equal(messages[0].to,'a@example.test'); assert(messages[0].text.includes('https://company.example.test/activate#invite='));
  const backup = path.join(f.dir,'fixture.zzbackup'), restore = path.join(f.dir,'restored');
  await createEncryptedBackup(f.dir,backup,'fixture-backup-password');
  await restoreEncryptedBackup(backup,restore,'fixture-backup-password');
  const restored=createApp({dataDir:restore});
  try { assert.equal(restored.db.prepare('SELECT COUNT(*) n FROM employee_invites').get().n,0); assert.equal(restored.db.prepare('SELECT COUNT(*) n FROM employee_batches').get().n,0); }
  finally { await restored.close(); }
});

test('HTTP实际供应员工页面及导入模块，登记当前schema', async t => {
  const f = await fixture(t);
  for (const p of ['/employees','/activate','/employees.js','/ui/forms.js']) { const r=await fetch(f.origin+p);assert.equal(r.status,200); assert((await r.text()).length>20); }
  assert.equal(f.app.db.prepare('SELECT MAX(version) v FROM schema_migrations').get().v,SCHEMA_VERSION);
});

test('并发激活只创建一次；预览限期和跨企业批次隔离', async t => {
  const f = await fixture(t), {api,app} = f;
  const p = await f.preview(['A,a@example.test,研发部,member']);
  await api('other','/register','POST',{email:'other@example.test',password,name:'Other',company:'Other'});
  const other='/workspaces/'+(await api('other','/me')).workspaces[0].id;
  await api('other',other+'/employees/confirm','POST',{batch:p.batch,confirm:true},404);
  const inv = (await f.confirm(p.batch)).invitations[0], token=tokenOf(inv);
  const responses=await Promise.all([1,2].map(()=>fetch(f.origin+'/api/employee-activation/accept',{method:'POST',headers:{Origin:f.origin,'Content-Type':'application/json'},body:JSON.stringify({token,password})})));
  assert.deepEqual(responses.map(x=>x.status).sort(),[200,400]);
  assert.equal(app.db.prepare('SELECT COUNT(*) n FROM users WHERE email=?').get('a@example.test').n,1);
  const expired = await f.preview(['B,b@example.test,研发部,member']);
  app.db.prepare('UPDATE employee_batches SET expires=0 WHERE id=?').run(expired.batch);
  await f.confirm(expired.batch,404);
});

test('schema16隔离升级保留原账号及主密钥；旧库不含邀请表；快照先于升级', async t => {
  const f=await fixture(t);await f.app.close();
  const {DatabaseSync}=await import('node:sqlite');
  const old=new DatabaseSync(path.join(f.dir,'zhizhu.sqlite'));
  old.exec('DROP TABLE employee_invites; DROP TABLE employee_batches; DELETE FROM schema_migrations WHERE version>16; INSERT OR IGNORE INTO schema_migrations(version,applied) VALUES(16,\'fixture\')');old.close();
  const key=fs.readFileSync(path.join(f.dir,'master.key'));
  const backup=path.join(f.dir,'before-upgrade.zzbackup');
  await createEncryptedBackup(f.dir,backup,'fixture-backup-password');assert(fs.statSync(backup).size>0);
  const upgraded=createApp({dataDir:f.dir});
  try {assert.equal(upgraded.db.prepare('SELECT MAX(version) v FROM schema_migrations').get().v,SCHEMA_VERSION);assert.equal(upgraded.db.prepare('SELECT email FROM users WHERE id=?').get(f.owner).email,'owner@example.test');assert.deepEqual(fs.readFileSync(path.join(f.dir,'master.key')),key);assert.equal(upgraded.db.prepare('SELECT COUNT(*) n FROM employee_invites').get().n,0);}
  finally {await upgraded.close();}
});
