// Reading a secret from the person at the keyboard, for the scripts they run themselves
// (model-key.cmd). Nothing here stores or prints the secret.
import { execFileSync } from 'node:child_process';

// Accepts the bare key or a line copied from an env file (NAME=value, optionally quoted).
// Returns '' when the text cannot be a key.
export function keyFrom(line) {
  let value = String(line ?? '').trim();
  const assigned = /^(?:export\s+)?[A-Za-z_][A-Za-z0-9_]*\s*=\s*(.*)$/.exec(value);
  if (assigned) value = assigned[1].trim();
  value = value.replace(/^(['"])(.*)\1$/, '$2').trim();
  return value.length < 20 || value.length > 1000 || /\s/.test(value) ? '' : value;
}

// The first line of a longer text (a whole env file, a copied code block) that holds a key.
// A line of the form NAME=value is preferred over a bare line.
export function keyFromText(text) {
  const lines = String(text ?? '').slice(0, 65536).split(/\r?\n/);
  return lines.filter((line) => line.includes('=')).map(keyFrom).find(Boolean) || lines.map(keyFrom).find(Boolean) || '';
}

// What the person copied, on Windows. Called only after the person asks for it at the prompt.
export function clipboardText() {
  if (process.platform !== 'win32') return '';
  try {
    return execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', 'Get-Clipboard -Raw'], { encoding: 'utf8', windowsHide: true, timeout: 15000 });
  } catch { return ''; }
}

// One line from the keyboard. Each character shows as * so the person can see that it arrived.
// Paste works; Ctrl+V takes the clipboard where the window does not paste by itself;
// Enter ends; Ctrl+C cancels.
// `fromClipboard` turns what Ctrl+V reads into the text to add (by default: the key in it).
export function hidden(prompt, fromClipboard = keyFromText) {
  return new Promise((resolve, reject) => {
    const input = process.stdin;
    process.stdout.write(prompt);
    let value = '';
    if (!input.isTTY) {
      input.setEncoding('utf8');
      input.on('data', (chunk) => { value += chunk; });
      input.on('end', () => resolve(value.split(/\r?\n/)[0]));
      return;
    }
    input.setRawMode(true);
    input.resume();
    input.setEncoding('utf8');
    const finish = (error) => {
      input.setRawMode(false);
      input.pause();
      input.removeListener('data', onData);
      process.stdout.write('\n');
      error ? reject(error) : resolve(value);
    };
    const add = (text) => { value += text; process.stdout.write('*'.repeat([...text].length)); };
    function onData(chunk) {
      for (const char of chunk) {
        if (char === '\u0003') return finish(new Error('已取消'));
        if (char === '\r' || char === '\n') return finish();
        if (char === '\u0016') add(fromClipboard(clipboardText()));
        else if (char === '\b' || char === '\u007f') { if (value) { value = [...value].slice(0, -1).join(''); process.stdout.write('\b \b'); } }
        else if (char >= ' ') add(char);
      }
    }
    input.on('data', onData);
  });
}


// One visible line from the keyboard; '' when the input has ended.
export async function ask(prompt) {
  const { createInterface } = await import('node:readline/promises');
  const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: !!process.stdin.isTTY });
  try { return (await rl.question(prompt)).trim(); } catch { return ''; } finally { rl.close(); }
}
