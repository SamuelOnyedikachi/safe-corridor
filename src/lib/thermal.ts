/**
 * ESC/POS thermal printing: STUB. Builds the byte stream a 58 mm Bluetooth/USB printer would accept, but nothing sends it
 * anywhere yet (that needs a print bridge on the clerk's device, e.g. the Flutter app or a WebUSB/Web Bluetooth helper).
 * Parks print today with the browser print page at /ticket/<id>/print.
 */
const ESC = 0x1b, GS = 0x1d;
export function escposTicket(lines: string[], qrData?: string): Buffer {
  const out: number[] = [ESC, 0x40, ESC, 0x61, 0x01];
  for (const l of lines) out.push(...Buffer.from(l.normalize("NFKD").replace(/[^\x20-\x7e]/g, "") + "\n", "ascii"));
  if (qrData) {
    const d = Buffer.from(qrData, "ascii"); const len = d.length + 3;
    out.push(GS, 0x28, 0x6b, 0x04, 0x00, 0x31, 0x41, 0x32, 0x00, GS, 0x28, 0x6b, 0x03, 0x00, 0x31, 0x43, 0x06,
      GS, 0x28, 0x6b, len & 0xff, len >> 8, 0x31, 0x50, 0x30, ...d, GS, 0x28, 0x6b, 0x03, 0x00, 0x31, 0x51, 0x30);
  }
  out.push(0x0a, 0x0a, 0x0a, GS, 0x56, 0x00);
  return Buffer.from(out);
}
