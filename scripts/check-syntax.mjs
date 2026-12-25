import fs from 'node:fs';import path from 'node:path';import {execFileSync} from 'node:child_process';
let count=0;
function check(folder){for(const e of fs.readdirSync(folder,{withFileTypes:true})){const file=path.join(folder,e.name);if(e.isDirectory())check(file);else if(/\.(?:mjs|js)$/.test(file)){execFileSync(process.execPath,['--check',file],{stdio:'pipe',windowsHide:true});count++;}}}
for(const folder of ['modules','plugins','public','scripts','test'])check(folder);
for(const file of fs.readdirSync('.'))if(file.endsWith('.mjs')){execFileSync(process.execPath,['--check',file],{stdio:'pipe',windowsHide:true});count++;}
console.log('Syntax checked: '+count+' files');
