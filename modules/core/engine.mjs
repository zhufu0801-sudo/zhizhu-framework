import fs from 'node:fs';
import path from 'node:path';
import { hash } from './values.mjs';
export function engineFiles(root) {
  const result = [];
  function walk(relative) {
    for (const entry of fs
      .readdirSync(path.join(root, relative), { withFileTypes: true })
      .sort((a, b) => a.name.localeCompare(b.name))) {
      const file = path.posix.join(relative, entry.name);
      if (entry.isDirectory()) walk(file);
      else if (entry.name.endsWith('.mjs')) result.push(file);
    }
  }
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    if (entry.isFile() && entry.name.endsWith('.mjs')) result.push(entry.name);
  }
  walk('modules');
  if (fs.existsSync(path.join(root, 'plugins'))) walk('plugins');
  return [...result, 'package.json', 'public/i18n.js', 'public/ja.js'].sort();
}
export function computeEngineFingerprint(root) {
  return hash(
    JSON.stringify(
      engineFiles(root).map((file) => [file, fs.readFileSync(path.join(root, file), 'utf8')]),
    ),
  );
}
