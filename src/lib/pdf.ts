/**
 * Minimal PDF writer (text only, Helvetica, A4) with no dependencies. Enough for a sealed manifest snapshot.
 * Output is deterministic for the same input, so the SHA-256 of the bytes is a stable fingerprint.
 */
const esc = (s: string) => s.replace(/[^\x20-\x7E]/g, (c) => ({ "₦": "N", "→": "->", "–": "-", "—": "-", "·": "-", "•": "*" } as Record<string, string>)[c] ?? "?").replace(/([\\()])/g, "\\$1");

export interface PdfLine { text: string; size?: number; bold?: boolean; gap?: number }

export function textPdf(lines: PdfLine[], opts: { title?: string; watermark?: string } = {}): Buffer {
  const W = 595, H = 842, M = 40;
  const pages: string[] = [];
  let y = H - M, cur: string[] = [];
  const flush = () => { pages.push(cur.join("\n")); cur = []; y = H - M; };
  for (const l of lines) {
    const size = l.size ?? 9;
    const lead = size + 3 + (l.gap ?? 0);
    if (y - lead < M) flush();
    y -= lead;
    cur.push(`BT /${l.bold ? "F2" : "F1"} ${size} Tf ${M} ${y.toFixed(1)} Td (${esc(l.text).slice(0, 160)}) Tj ET`);
  }
  if (cur.length || !pages.length) flush();
  const objs: string[] = [];
  objs[1] = "<< /Type /Catalog /Pages 2 0 R >>";
  objs[3] = "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>";
  objs[4] = "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>";
  const kids: string[] = [];
  pages.forEach((content, i) => {
    const pageId = 5 + i * 2, contentId = pageId + 1;
    kids.push(`${pageId} 0 R`);
    const footer = `BT /F1 7 Tf ${M} 20 Td (${esc(`${opts.title ?? "Safe Corridor"} - page ${i + 1} of ${pages.length}`)}) Tj ET`;
    const mark = opts.watermark ? [760, 560, 360, 160].map((yy) => `BT /F1 8 Tf ${M} ${yy} Td (${esc(opts.watermark!)}) Tj ET`).join("\n") : "";
    const stream = content + "\n" + footer + (mark ? "\n" + mark : "");
    objs[pageId] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${contentId} 0 R >>`;
    objs[contentId] = `<< /Length ${Buffer.byteLength(stream, "latin1")} >>\nstream\n${stream}\nendstream`;
  });
  objs[2] = `<< /Type /Pages /Kids [${kids.join(" ")}] /Count ${pages.length} >>`;
  let out = "%PDF-1.4\n";
  const offsets: number[] = [];
  for (let i = 1; i < objs.length; i++) {
    offsets[i] = Buffer.byteLength(out, "latin1");
    out += `${i} 0 obj\n${objs[i]}\nendobj\n`;
  }
  const xref = Buffer.byteLength(out, "latin1");
  out += `xref\n0 ${objs.length}\n0000000000 65535 f \n` + offsets.slice(1).map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("");
  out += `trailer\n<< /Size ${objs.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, "latin1");
}
