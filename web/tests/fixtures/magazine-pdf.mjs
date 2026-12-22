// A small PDF with one page of plain text per item; line breaks become separate lines.
export function textPdf(pages) {
  const escape = (text) => text.replace(/[\\()]/g, '\\$&');
  const streams = pages.map((page) => `BT /F1 9 Tf 14 TL 40 160 Td ${page.split('\n').map((line) => `(${escape(line)}) Tj T*`).join(' ')} ET`);
  const n = pages.length, font = 3 + 2 * n;
  const objects = ['<</Type/Catalog/Pages 2 0 R>>', `<</Type/Pages/Kids[${pages.map((_, i) => `${3 + i} 0 R`).join(' ')}]/Count ${n}>>`,
    ...pages.map((_, i) => `<</Type/Page/Parent 2 0 R/MediaBox[0 0 800 200]/Contents ${3 + n + i} 0 R/Resources<</Font<</F1 ${font} 0 R>>>>>>`),
    ...streams.map((text) => `<</Length ${text.length}>>\nstream\n${text}\nendstream`), '<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>'];
  let body = '%PDF-1.4\n';
  const offsets = objects.map((item, index) => { const at = body.length; body += `${index + 1} 0 obj\n${item}\nendobj\n`; return at; });
  const xref = body.length;
  return Buffer.from(`${body}xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((at) => `${String(at).padStart(10, '0')} 00000 n \n`).join('')}trailer<</Size ${objects.length + 1}/Root 1 0 R>>\nstartxref\n${xref}\n%%EOF`);
}
