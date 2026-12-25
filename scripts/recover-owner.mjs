// Local server operator recovery only; never exposed through an HTTP route.
import fs from 'node:fs';import path from 'node:path';import {fileURLToPath} from 'node:url';
import {DatabaseSync} from 'node:sqlite';
import {passwordHash} from '../modules/security/credentials.mjs';
import {transaction} from '../modules/storage/sqlite.mjs';
import {id,now} from '../modules/core/values.mjs';
export async function recoverOwner(dataDir,tenant,email,password){
  if(!dataDir||!tenant||!email)throw Error('必须明确指定数据目录、企业ID和已有成员邮箱');
  const file=path.join(fs.realpathSync(dataDir),'zhizhu.sqlite');
  if(!fs.statSync(file).isFile())throw Error('数据库不存在');
  const digest=await passwordHash(password),db=new DatabaseSync(file);
  try{
    return transaction(db,()=>{
      const user=db.prepare('SELECT u.id FROM users u JOIN members m ON m.user=u.id JOIN tenants t ON t.id=m.tenant WHERE m.tenant=? AND u.email=?').get(tenant,email.trim().toLowerCase());
      if(!user)throw Error('指定企业中没有此成员；没有修改数据');
      db.prepare("UPDATE members SET role='owner' WHERE tenant=? AND user=?").run(tenant,user.id);
      db.prepare('UPDATE users SET password=? WHERE id=?').run(digest,user.id);
      db.prepare('DELETE FROM sessions WHERE user=?').run(user.id);
      db.prepare('DELETE FROM account_tokens WHERE user=?').run(user.id);
      db.prepare('INSERT INTO audits VALUES(?,?,?,?,?)').run(id(),tenant,user.id,'服务器本机应急恢复管理员；密码已更新，全部会话及账号令牌已撤销',now());
      return {ok:true};
    });
  }finally{db.close();}
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const [dataDir,tenant,email,...extra]=process.argv.slice(2),password=process.env.ZHIZHU_RECOVERY_PASSWORD;
  delete process.env.ZHIZHU_RECOVERY_PASSWORD;
  try{if(extra.length||!password)throw Error('用法：node scripts/recover-owner.mjs <数据目录> <企业ID> <已有成员邮箱>；新密码从 ZHIZHU_RECOVERY_PASSWORD 读取');await recoverOwner(dataDir,tenant,email,password);console.log('管理员已恢复；全部旧会话已撤销，请使用新密码登录。');}
  catch(e){console.error(e.message);process.exitCode=1;}
}
