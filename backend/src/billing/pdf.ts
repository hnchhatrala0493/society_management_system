/** A one-page text PDF. Letters outside Latin-1 are replaced, so callers pass codes such as INR instead of a currency sign. */
export function textPdf(title: string, lines: string[]) {
  const safe = (text: string) => text.replace(/[^\x20-\x7e\xa0-\xff]/g, '?').replace(/[\\()]/g, '\\$&');
  const body = ['BT /F2 18 Tf 56 780 Td (' + safe(title) + ') Tj ET', ...lines.slice(0, 40).map((text, index) => 'BT /F1 11 Tf 56 ' + (744 - index * 18) + ' Td (' + safe(text.slice(0, 95)) + ') Tj ET')].join('\n');
  const font = (name: string) => '<< /Type /Font /Subtype /Type1 /BaseFont /' + name + ' /Encoding /WinAnsiEncoding >>';
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R /F2 5 0 R >> >> /Contents 6 0 R >>', font('Helvetica'), font('Helvetica-Bold'),
    '<< /Length ' + Buffer.byteLength(body, 'latin1') + ' >>\nstream\n' + body + '\nendstream'];
  let out = '%PDF-1.4\n';
  const offsets = objects.map((object, index) => { const at = out.length; out += (index + 1) + ' 0 obj\n' + object + '\nendobj\n'; return at; });
  const start = out.length;
  out += 'xref\n0 ' + (objects.length + 1) + '\n0000000000 65535 f \n' + offsets.map(at => String(at).padStart(10, '0') + ' 00000 n \n').join('') +
    'trailer\n<< /Size ' + (objects.length + 1) + ' /Root 1 0 R >>\nstartxref\n' + start + '\n%%EOF';
  return Buffer.from(out, 'latin1');
}
