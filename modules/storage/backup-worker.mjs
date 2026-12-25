import path from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {createEncryptedBackup,restoreEncryptedBackup} from './encrypted-backup.mjs';
process.on('disconnect',()=>process.exit(0));
process.once('message',async({source,target,password,verifyDir})=>{
  try{
    const result=await createEncryptedBackup(source,target,password),restored=path.join(verifyDir,'restore');
    await restoreEncryptedBackup(target,restored,password);
    const db=new DatabaseSync(path.join(restored,'zhizhu.sqlite'),{readOnly:true});
    try{if(db.prepare('PRAGMA integrity_check').get().integrity_check!=='ok')throw Error('integrity');}finally{db.close();}
    process.send({ok:true,result},()=>process.disconnect());
  }catch{process.send({ok:false},()=>process.disconnect());}
});
