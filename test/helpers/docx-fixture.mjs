import JSZip from 'jszip';
export async function docxFixture() {
  const zip = new JSZip(), ns = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
  const p = s => `<w:p><w:r><w:t>${s}</w:t></w:r></w:p>`;
  const cell = (s, pr = '') => `<w:tc><w:tcPr>${pr}</w:tcPr>${p(s)}</w:tc>`;
  zip.file('[Content_Types].xml', '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/></Types>');
  zip.file('word/styles.xml', `<w:styles xmlns:w="${ns}"><w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/></w:style><w:style w:type="paragraph" w:styleId="CustomJP"><w:name w:val="見出し 2"/></w:style></w:styles>`);
  zip.file('word/numbering.xml', `<w:numbering xmlns:w="${ns}"><w:abstractNum w:abstractNumId="0"><w:lvl w:ilvl="0"><w:start w:val="5"/><w:numFmt w:val="decimal"/><w:lvlText w:val="%1."/></w:lvl></w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num></w:numbering>`);
  zip.file('word/footnotes.xml', `<w:footnotes xmlns:w="${ns}"><w:footnote w:id="2">${p('注释：仅限虚构测试，不含预留库存。')}</w:footnote></w:footnotes>`);
  zip.file('word/document.xml', `<w:document xmlns:w="${ns}" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><w:body>
    <w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>虚构库存规则</w:t></w:r></w:p>
    ${p('保修24个月，不包含耗材。&lt;script&gt;不可执行&lt;/script&gt;')}
    <w:p><w:pPr><w:pStyle w:val="CustomJP"/></w:pPr><w:r><w:t>日本向け在庫</w:t></w:r></w:p>
    <w:tbl><w:tr>${cell('型号')}${cell('可用库存（件）')}${cell('备注')}</w:tr>
      ${Array.from({length:32}, (_,i) => `<w:tr>${cell('SKU-'+String(i+1).padStart(4,'0'))}${cell(i===31?'0':String(i+1))}${cell('不含预留；返品不可。')}</w:tr>`).join('')}
    </w:tbl>
    <w:tbl><w:tr>${cell('合并标题','<w:gridSpan w:val="2"/>')}${cell('第三列')}</w:tr><w:tr>${cell('A')}${cell('B')}${cell('C')}</w:tr></w:tbl>
    <w:tbl><w:tr>${cell('仅限首行','<w:vMerge w:val="restart"/>')}${cell('第一行第二列')}</w:tr><w:tr>${cell('','<w:vMerge/>')}${cell('第二行第二列')}</w:tr></w:tbl>
    <w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr></w:pPr><w:r><w:t>不得伪造列表原编号。</w:t></w:r></w:p>
    <w:p><w:hyperlink r:id="external"><w:r><w:t>仅保留链接文字</w:t></w:r></w:hyperlink><w:r><w:footnoteReference w:id="2"/></w:r></w:p>
  </w:body></w:document>`);
  zip.file('word/_rels/document.xml.rels', '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="external" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="http://127.0.0.1:1/never-fetch" TargetMode="External"/></Relationships>');
  return zip.generateAsync({type:'nodebuffer'});
}
