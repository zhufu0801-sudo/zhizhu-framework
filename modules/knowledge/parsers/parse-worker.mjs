import { parseFile } from './parse.mjs';
process.once('message', async (data) => {
  try {
    const text = data.workbook === true
      ? await (await import('../../data/file-parser.mjs')).parseWorkbook(data.name,Buffer.from(data.base64,'base64'),data.encoding)
      : data.dataFile === true
      ? await (await import('../../data/file-parser.mjs')).parseDataFile(data.name,Buffer.from(data.base64,'base64'),data.encoding)
      : data.roster === true
      ? await (await import('../../identity/roster-parser.mjs')).parseRoster(data.name, Buffer.from(data.base64, 'base64'), data.encoding)
      : await parseFile(data.name, Buffer.from(data.base64, 'base64'), {forceOcr:data.forceOcr===true,encoding:data.encoding,noOcr:data.noOcr===true});
    process.send({ text }, () => process.disconnect());
  } catch (e) {
    process.send(
      {
        error: e.status ? e.message : '解析失败，文件可能损坏、加密或过于复杂',
        status: e.status || 400,
      },
      () => process.disconnect(),
    );
  }
});
