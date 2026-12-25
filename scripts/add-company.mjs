// Server operator only; never exposed through an HTTP route. Adds another company to a server that is already running
// and makes an existing account its owner. No password is set or read: the person signs in as before and picks the company.
import fs from 'node:fs';import path from 'node:path';import {fileURLToPath} from 'node:url';
import {DatabaseSync} from 'node:sqlite';
import {transaction} from '../modules/storage/sqlite.mjs';
import {id,now} from '../modules/core/values.mjs';
export function addCompany(dataDir,email,name){
  const title=String(name||'').trim(),mail=String(email||'').trim().toLowerCase();
  if(!dataDir||!mail||!title||title.length>100)throw Error('必须指定数据目录、已有账号的邮箱和公司名（100 字以内）');
  const file=path.join(fs.realpathSync(dataDir),'zhizhu.sqlite');
  if(!fs.existsSync(file))throw Error('数据库不存在');
  const db=new DatabaseSync(file);
  try{
    db.exec('PRAGMA busy_timeout=5000');
    return transaction(db,()=>{
      const user=db.prepare('SELECT id FROM users WHERE email=?').get(mail);
      if(!user)throw Error('没有这个账号；没有修改数据');
      if(db.prepare('SELECT 1 FROM tenants t JOIN members m ON m.tenant=t.id WHERE t.name=? AND m.user=?').get(title,user.id))throw Error('这个账号已经有同名的公司；没有修改数据');
      const tenant=id();
      db.prepare('INSERT INTO tenants(id,name) VALUES(?,?)').run(tenant,title);
      db.prepare('INSERT INTO members VALUES(?,?,?)').run(tenant,user.id,'owner');
      db.prepare('INSERT INTO audits VALUES(?,?,?,?,?)').run(id(),tenant,user.id,'服务器本机新建企业空间',now());
      return {id:tenant,name:title};
    });
  }finally{db.close();}
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const [dataDir,email,name,...extra]=process.argv.slice(2);
  try{if(extra.length)throw Error('用法：node scripts/add-company.mjs <数据目录> <已有账号邮箱> <公司名>');console.log(JSON.stringify(addCompany(dataDir,email,name)));}
  catch(e){console.error(e.message);process.exitCode=1;}
}
