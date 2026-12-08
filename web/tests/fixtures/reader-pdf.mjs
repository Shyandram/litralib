export function readerTestPdf({ figures = false } = {}) {
  const stream = page => { const text = `BT /F1 20 Tf 50 730 Td (LitraLib Reader Example Page ${page}) Tj 0 -40 Td (Research reading and search test.) Tj ET${figures ? `\n0.8 g 50 610 180 40 re f 0 g 1 w 230 630 m 290 630 l S 0.8 g 290 610 180 40 re f 0 g BT /F1 14 Tf 65 625 Td (Input features) Tj 240 0 Td (Output features) Tj ET BT /F1 12 Tf 50 580 Td (Figure ${page}: Research architecture for image restoration and feature processing.) Tj ET` : ''}`; return `<< /Length ${Buffer.byteLength(text)} >>\nstream\n${text}\nendstream`; };
  const page = content => `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 9 0 R >> >> /Contents ${content} 0 R >>`;
  const objects = ['<< /Type /Catalog /Pages 2 0 R /Outlines 10 0 R >>','<< /Type /Pages /Count 3 /Kids [3 0 R 5 0 R 7 0 R] >>',page(4),stream(1),page(6),stream(2),page(8),stream(3),'<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>','<< /Type /Outlines /First 11 0 R /Last 12 0 R /Count 2 >>','<< /Title (Introduction) /Parent 10 0 R /Next 12 0 R /Dest [3 0 R /Fit] >>','<< /Title (Conclusion) /Parent 10 0 R /Prev 11 0 R /Dest [7 0 R /Fit] >>'];
  let pdf='%PDF-1.4\n'; const offsets=[0];
  for(const [index,object] of objects.entries()){offsets.push(Buffer.byteLength(pdf));pdf+=`${index+1} 0 obj\n${object}\nendobj\n`;}
  const xref=Buffer.byteLength(pdf);pdf+=`xref\n0 ${objects.length+1}\n0000000000 65535 f \n`+offsets.slice(1).map(n=>String(n).padStart(10,'0')+' 00000 n \n').join('')+`trailer\n<< /Size ${objects.length+1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(pdf);
}

// Links deliberately target a reference halfway down the last page, rather than its heading.
export function readerReferencePdf() {
  const stream = text => `<< /Length ${Buffer.byteLength(text)} >>\nstream\n${text}\nendstream`;
  const page = (content, annotations = '') => `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 9 0 R >> >> /Contents ${content} 0 R ${annotations} >>`;
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R /Names << /Dests << /Names [(cite.reader) [7 0 R /XYZ 50 360 null]] >> >> >>',
    '<< /Type /Pages /Count 3 /Kids [3 0 R 5 0 R 7 0 R] >>',
    page(4, '/Annots [10 0 R 11 0 R]'),
    stream('BT /F1 20 Tf 50 730 Td (Reading with references) Tj /F1 14 Tf 0 -160 Td (A useful result is explained here:) Tj 0 -50 Td (https://example.org/plain) Tj 0 -50 Td (Publisher website) Tj ET BT /F1 14 Tf 300 570 Td ([1]) Tj ET'),
    page(6), stream('BT /F1 20 Tf 50 730 Td (Methods) Tj ET'),
    page(8), stream('BT /F1 20 Tf 50 730 Td (References) Tj /F1 14 Tf 0 -60 Td ([0] Another reference above the target.) Tj 0 -310 Td ([1] Ada Reader. A precise reference destination. 2026.) Tj 0 -24 Td (https://doi.org/10.1234/reader) Tj 0 -70 Td ([2] A different reference below the target.) Tj ET'),
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    '<< /Type /Annot /Subtype /Link /Rect [299 567 317 582] /Border [0 0 0] /A << /S /GoTo /D (cite.reader) >> >>',
    '<< /Type /Annot /Subtype /Link /Rect [50 466 170 484] /Border [0 0 0] /A << /S /URI /URI (https://example.org/publisher) >> >>',
  ];
  let pdf = '%PDF-1.4\n'; const offsets = [];
  for (const [index, object] of objects.entries()) { offsets.push(Buffer.byteLength(pdf)); pdf += `${index + 1} 0 obj\n${object}\nendobj\n`; }
  const xref = Buffer.byteLength(pdf);
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n` + offsets.map(n => String(n).padStart(10, '0') + ' 00000 n \n').join('') + `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(pdf);
}

export function readerSlidesPlan({ presentation } = {}) {
  // The fixture PDF's own text names the research architecture and feature processing, so both names are grounded there.
  const plan = { ...(presentation ? { presentation } : {}), slides: [
    { kind: 'contributions', title: 'What this paper adds', bullets: [], items: [
      { name: 'Research architecture', role: 'Turns input features into reconstructed output features.', sourceQuote: 'Research architecture for image restoration and feature processing' },
      { name: 'feature processing', role: 'Restores missing detail while keeping the input structure.', sourceQuote: 'Research architecture for image restoration and feature processing' },
    ] },
    { kind: 'text', title: 'The core idea', bullets: ['A research architecture processes input features into reconstructed output features.'] },
    { kind: 'text', title: 'Problem and motivation', bullets: ['Preserve image structure while restoring details.'] },
    { kind: 'text', title: 'How the method works', bullets: ['Extract input features, process their representation, then reconstruct the output.'] },
    { kind: 'figure', title: 'Figure 1 · Original paper evidence', figureIndex: 0, bullets: ['The original diagram links input features to output features, illustrating the processing described in the saved method.'] },
    { kind: 'figure', title: 'Figure 2 · Original paper evidence', figureIndex: 1, bullets: ['This original figure provides a second view of the research architecture and its feature-processing mechanism.'] },
    { kind: 'text', title: 'Limitations and takeaways', bullets: ['Quantitative metrics are not available in the supplied fixture. Check the original paper before reusing the method.'] },
  ] };
  const sections = ['Overview', 'Overview', 'Motivation', 'Method', 'Evidence', 'Evidence', 'Discussion'];
  plan.slides.forEach((slide, index) => { slide.section = sections[index]; slide.layout = 'bullets'; });
  plan.slides[2].layout = 'comparison';
  plan.slides[2].bullets = ['Challenge: restoration must recover missing detail.', 'Goal: preserve the structure of the original input.'];
  plan.slides[3].layout = 'steps';
  plan.slides[3].bullets = ['Extract input features.', 'Process their representation.', 'Reconstruct output features.'];
  plan.slides[3].takeaway = 'Each processing stage has a distinct role in reconstruction.';
  return JSON.stringify(plan);
}
