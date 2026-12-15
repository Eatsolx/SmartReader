// A tiny valid PDF generated in memory: no network fixtures or user documents.
export function pdfFixture(
  pages = 12,
  options: {
    dense?: boolean;
    userUnit?: number;
    rotation?: number;
    language?: string;
    baseFont?: 'Helvetica' | 'Times-Roman' | 'Courier';
  } = {},
): Buffer {
  const objects: string[] = [];
  const add = (content: string) => {
    objects.push(content);
    return objects.length;
  };
  add(
    `<< /Type /Catalog /Pages 2 0 R /Outlines 4 0 R ${options.language ? `/Lang (${options.language})` : ''} >>`,
  );
  add(
    `<< /Type /Pages /Kids [${Array.from({ length: pages }, (_, i) => `${6 + i * 2} 0 R`).join(' ')}] /Count ${pages} >>`,
  );
  add(`<< /Type /Font /Subtype /Type1 /BaseFont /${options.baseFont ?? 'Helvetica'} >>`);
  add('<< /Type /Outlines /First 5 0 R /Last 5 0 R /Count 1 >>');
  add('<< /Title (A quiet beginning) /Parent 4 0 R /Dest [6 0 R /Fit] >>');
  for (let page = 1; page <= pages; page++) {
    const next = objects.length + 2;
    const width = page === 3 ? 792 : 612;
    const height = page === 3 ? 612 : 792;
    const links = page === 1 ? `/Annots [${6 + pages * 2} 0 R ${7 + pages * 2} 0 R]` : '';
    add(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${width} ${height}] /UserUnit ${options.userUnit ?? 1} /Rotate ${options.rotation ?? 0} /Resources << /Font << /F1 3 0 R >> >> /Contents ${next} 0 R ${links} >>`,
    );
    const searchable = options.dense
      ? '(Searchable) Tj /F1 13.1 Tf ( text and selectable words.) Tj'
      : '(Searchable text and selectable words.) Tj';
    const stream = `BT /F1 24 Tf 60 ${height - 90} Td (Quiet reading. Page ${page}.) Tj 0 -40 Td /F1 13 Tf (A white page. Nothing in the way.) Tj 0 -${options.dense ? 14 : 24} Td ${searchable} ${page === 1 ? '0 -40 Td (Go to page 3.) Tj 0 -30 Td (Open example.com.) Tj' : ''} ET`;
    add(`<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`);
  }
  add(
    `<< /Type /Annot /Subtype /Link /Rect [60 592 200 612] /Border [0 0 0] /Dest [${6 + (Math.min(pages, 3) - 1) * 2} 0 R /Fit] >>`,
  );
  add(
    '<< /Type /Annot /Subtype /Link /Rect [60 562 210 582] /Border [0 0 0] /A << /S /URI /URI (https://example.com/) >> >>',
  );
  let file = '%PDF-1.7\n';
  const offsets = [0];
  objects.forEach((object, index) => {
    offsets.push(Buffer.byteLength(file));
    file += `${index + 1} 0 obj\n${object}\nendobj\n`;
  });
  const xref = Buffer.byteLength(file);
  file += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  file += offsets
    .slice(1)
    .map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`)
    .join('');
  file += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(file);
}

// Explicit white paper, vector accents, a transparency group and an RGB image:
// a blanket inversion/grayscale filter cannot pass this fixture's pixel tests.
export function colorFixture(): Buffer {
  const image = ['ff0000', '00ff00', '0000ff', 'ffffff'].join('') + '>';
  const group = '1 1 1 rg 0 0 240 80 re f 0 0 0 rg BT /F1 16 Tf 12 35 Td (Group text) Tj ET';
  const stream =
    '1 1 1 rg 0 0 612 792 re f 0 0 0 rg BT /F1 24 Tf 60 700 Td (Readable paper) Tj ET 1 0 0 rg 60 550 100 40 re f 0 0 1 rg 180 550 100 40 re f .5 .5 .5 rg 300 550 100 40 re f q 1 0 0 1 60 400 cm /G1 Do Q q 240 0 0 120 60 200 cm /Im1 Do Q';
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> /XObject << /Im1 6 0 R /G1 7 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    `<< /Type /XObject /Subtype /Image /Width 2 /Height 2 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Interpolate false /Filter /ASCIIHexDecode /Length ${image.length} >>\nstream\n${image}\nendstream`,
    `<< /Type /XObject /Subtype /Form /BBox [0 0 240 80] /Group << /S /Transparency /CS /DeviceRGB >> /Resources << /Font << /F1 4 0 R >> >> /Length ${group.length} >>\nstream\n${group}\nendstream`,
  ];
  let file = '%PDF-1.7\n';
  const offsets = objects.map((object, index) => {
    const offset = file.length;
    file += `${index + 1} 0 obj\n${object}\nendobj\n`;
    return offset;
  });
  const xref = file.length;
  file += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(file);
}
