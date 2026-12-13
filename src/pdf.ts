// Enkel PDF-generator utan beroenden: text på A4 med Helvetica (å, ä, ö fungerar via WinAnsi).

export type PdfLine = { text: string; size?: number; bold?: boolean; gap?: number };

/** Gör om text till bytes i WinAnsi (Latin-1); tecken som inte finns blir '?' */
function winAnsi(s: string): number[] {
  const map: Record<string, number> = { '–': 0x96, '—': 0x97, '’': 0x92, '‘': 0x91, '“': 0x93, '”': 0x94, '•': 0x95, '€': 0x80 };
  return [...s].map((ch) => map[ch] ?? (ch.charCodeAt(0) < 256 ? ch.charCodeAt(0) : 63));
}
const escape = (bytes: number[]) =>
  bytes.flatMap((b) => (b === 0x28 || b === 0x29 || b === 0x5c ? [0x5c, b] : [b]));

/** Bryter en rad så att den får plats på sidan (ungefärlig teckenbredd för Helvetica) */
function wrap(text: string, size: number, maxWidth: number): string[] {
  const perChar = size * 0.5;
  const max = Math.max(10, Math.floor(maxWidth / perChar));
  const out: string[] = [];
  for (const para of text.split('\n')) {
    let row = '';
    for (const word of para.split(' ')) {
      if ((row ? row.length + 1 : 0) + word.length > max && row) {
        out.push(row);
        row = word;
      } else row = row ? `${row} ${word}` : word;
    }
    out.push(row);
  }
  return out;
}

export function makePdf(lines: PdfLine[]): Blob {
  const W = 595, H = 842, M = 64;
  const pages: number[][] = [];
  let cur: number[] = [];
  let y = H - M;
  const push = (s: string) => cur.push(...winAnsi(s));
  for (const l of lines) {
    const size = l.size ?? 11;
    y -= l.gap ?? 0;
    for (const row of wrap(l.text, size, W - 2 * M)) {
      if (y - size * 1.4 < M) {
        pages.push(cur);
        cur = [];
        y = H - M;
      }
      y -= size * 1.4;
      push(`BT /${l.bold ? 'F2' : 'F1'} ${size} Tf ${M} ${y.toFixed(1)} Td (`);
      cur.push(...escape(winAnsi(row)));
      push(') Tj ET\n');
    }
  }
  pages.push(cur);

  // Objekt: 1 katalog, 2 sidträd, 3-4 typsnitt, sedan sida + innehåll per sida
  const objs: number[][] = [];
  const enc = (s: string) => [...s].map((c) => c.charCodeAt(0));
  const kids = pages.map((_, i) => `${5 + i * 2} 0 R`).join(' ');
  objs.push(enc('<< /Type /Catalog /Pages 2 0 R >>'));
  objs.push(enc(`<< /Type /Pages /Kids [${kids}] /Count ${pages.length} >>`));
  objs.push(enc('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>'));
  objs.push(enc('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>'));
  pages.forEach((content, i) => {
    objs.push(enc(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${6 + i * 2} 0 R >>`));
    objs.push([...enc(`<< /Length ${content.length} >>\nstream\n`), ...content, ...enc('\nendstream')]);
  });

  const out: number[] = enc('%PDF-1.4\n%\xe2\xe3\xcf\xd3\n');
  const offsets: number[] = [];
  objs.forEach((o, i) => {
    offsets.push(out.length);
    out.push(...enc(`${i + 1} 0 obj\n`), ...o, ...enc('\nendobj\n'));
  });
  const xref = out.length;
  out.push(...enc(`xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`));
  offsets.forEach((o) => out.push(...enc(`${String(o).padStart(10, '0')} 00000 n \n`)));
  out.push(...enc(`trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`));
  return new Blob([new Uint8Array(out)], { type: 'application/pdf' });
}
