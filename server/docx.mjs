/** Lettura di un .docx senza dipendenze: uno zip letto con node:zlib e il
 *  documento XML di Word. Restituisce i paragrafi in ordine, con il livello del
 *  titolo se Word lo conosce. Il testo non viene riscritto. */

import zlib from "node:zlib";

const SIG_EOCD = 0x06054b50;
const SIG_CENTRAL = 0x02014b50;

function fail(msg) {
  return Object.assign(new Error(msg), { status: 400 });
}

function endOfCentralDirectory(buf) {
  const min = Math.max(0, buf.length - 22 - 65535);
  for (let i = buf.length - 22; i >= min; i--) {
    if (buf.readUInt32LE(i) === SIG_EOCD) return i;
  }
  return -1;
}

export function unzipEntry(buf, wanted) {
  if (!Buffer.isBuffer(buf) || buf.length < 22) throw fail("Il file è vuoto o non è uno zip.");
  const eocd = endOfCentralDirectory(buf);
  if (eocd < 0) throw fail("Il file non è un archivio zip valido. Serve un .docx di Word.");

  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);

  for (let i = 0; i < count; i++) {
    if (p + 46 > buf.length || buf.readUInt32LE(p) !== SIG_CENTRAL) break;
    const method = buf.readUInt16LE(p + 10);
    const compSize = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const localOffset = buf.readUInt32LE(p + 42);
    const name = buf.toString("utf8", p + 46, p + 46 + nameLen);

    if (name === wanted) {
      const lnameLen = buf.readUInt16LE(localOffset + 26);
      const lextraLen = buf.readUInt16LE(localOffset + 28);
      const start = localOffset + 30 + lnameLen + lextraLen;
      const data = buf.subarray(start, start + compSize);
      if (method === 0) return Buffer.from(data);
      if (method === 8) return zlib.inflateRawSync(data);
      throw fail("Compressione non supportata nel file .docx.");
    }

    p += 46 + nameLen + extraLen + commentLen;
  }

  return null;
}

const ENT = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

function unescape(s) {
  return s.replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z]+);/g, (m, g) => {
    if (g[0] === "#") {
      const code = g[1] === "x" || g[1] === "X" ? parseInt(g.slice(2), 16) : parseInt(g.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : m;
    }
    return ENT[g] ?? m;
  });
}

function levelOf(body) {
  const outline = /<w:outlineLvl[^>]*w:val="(\d+)"/.exec(body);
  if (outline) return Math.min(3, Number(outline[1]) + 1);
  const style = /<w:pStyle[^>]*w:val="([^"]+)"/.exec(body);
  if (!style) return null;
  const hit = /(?:heading|titolo)\s*(\d)/i.exec(style[1]);
  if (hit) return Math.min(3, Number(hit[1]) || 1);
  if (/^(heading|titolo)$/i.test(style[1])) return 1;
  return null;
}

/** Paragrafi del documento: [{text, level}]. level è null se non è un titolo. */
export function docxParagraphs(buf) {
  const xml = unzipEntry(buf, "word/document.xml");
  if (!xml) throw fail("Manca word/document.xml: non sembra un .docx di Word.");

  const s = xml.toString("utf8");
  const out = [];
  const re = /<w:p\b[^>]*>([\s\S]*?)<\/w:p>/g;
  let m;

  while ((m = re.exec(s))) {
    const body = m[1];
    const text = [...body.matchAll(/<w:t\b[^>]*>([\s\S]*?)<\/w:t>/g)]
      .map(x => unescape(x[1]))
      .join("")
      .replace(/\s+/g, " ")
      .trim();
    if (!text) continue;
    out.push({ text, level: levelOf(body) });
  }

  if (!out.length) throw fail("Il documento non contiene testo.");
  return out;
}
