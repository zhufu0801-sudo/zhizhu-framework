import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { createWorker } from 'tesseract.js';
import { fail } from '../../core/values.mjs';
const require = createRequire(import.meta.url);
export function imageSize(buffer) {
  let w, h;
  if (
    buffer.length >= 24 &&
    buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
  ) {
    w = buffer.readUInt32BE(16);
    h = buffer.readUInt32BE(20);
  } else if (buffer[0] === 255 && buffer[1] === 216) {
    let i = 2;
    while (i + 4 < buffer.length) {
      if (buffer[i++] !== 255) break;
      while (buffer[i] === 255) i++;
      const marker = buffer[i++];
      if (marker === 217 || marker === 218) break;
      if (marker === 1 || (marker >= 208 && marker <= 215)) continue;
      const n = buffer.readUInt16BE(i);
      if (n < 2 || i + n > buffer.length) break;
      if ([192, 193, 194].includes(marker) && n >= 8) {
        h = buffer.readUInt16BE(i + 3);
        w = buffer.readUInt16BE(i + 5);
        break;
      }
      i += n;
    }
  }
  if (!w || !h) fail(400, 'OCR仅支持有效PNG/JPEG图片');
  if (w > 12000 || h > 12000 || w * h > 16000000) fail(413, 'OCR图片最多1600万像素，请缩小或拆分');
  return { width: w, height: h };
}
export async function createLocalOcr() {
  // Explicit local model directory prevents implicit CDN downloads and large IPC model serialization.
  const tempRoot = process.env.ZHIZHU_OCR_TEMP_DIR || os.tmpdir();
  const directory = fs.mkdtempSync(path.join(tempRoot, 'zhizhu-ocr-models-'));
  const clean = () => {
    if (
      path.dirname(directory) === tempRoot &&
      path.basename(directory).startsWith('zhizhu-ocr-models-')
    )
      fs.rmSync(directory, { recursive: true, force: true });
  };
  let worker;
  try {
    for (const code of ['chi_sim', 'jpn', 'eng']) {
      const model = require('@tesseract.js-data/' + code);
      fs.copyFileSync(
        path.join(path.dirname(model.langPath), '4.0.0_best_int', code + '.traineddata.gz'),
        path.join(directory, code + '.traineddata.gz'),
      );
    }
    worker = await createWorker('chi_sim+jpn+eng', 1, {
      langPath: directory,
      cacheMethod: 'none',
      errorHandler: () => {},
    });
  } catch (e) {
    clean();
    throw e;
  }
  return {
    async recognize(bytes, page) {
      imageSize(Buffer.from(bytes));
      const { data } = await worker.recognize(bytes);
      const text = data.text.trim();
      return text
        ? `第 ${page} 页 [OCR / 文字認識 · confidence ${Math.round(data.confidence)} · 请人工核对 / 要確認]\n${text}`
        : '';
    },
    close: async () => {
      try {
        await worker.terminate();
      } finally {
        clean();
      }
    },
  };
}
