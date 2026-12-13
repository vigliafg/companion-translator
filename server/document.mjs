/** Lettura del documento: blocchi, titoli candidati, albero dei capitoli.
 *  Qui non passa mai una riscrittura: il testo si copia così com'è. */

const TITLE_HINT = /^(?:capitolo|parte|libro|prologo|epilogo|prefazione|indice|chapter|part|book|prologue|epilogue)\b/i;
const ROMAN = /^[IVXLC]+[.)]?$/i;
const NUM = /^\d{1,3}[.)]?$/;
const CAPS = /^[A-Z0-9À-Ú\s'’—–.\-:!,?]+$/;

const firstLine = t => String(t || "").trim().split("\n")[0];

/** Testo importato: blocchi separati da una riga vuota. Le battute di dialogo
 *  restano dentro lo stesso blocco. Gli id sono stabili, non indici di posizione. */
export function splitText(text, startId = 1) {
  const chunks = String(text || "").replace(/\r\n?/g, "\n").split(/\n\s*\n+/);
  const out = [];
  for (const c of chunks) {
    const t = c.trim();
    if (!t) continue;
    out.push({ id: out.length + startId, kind: "text", source: t });
  }
  return out;
}

export function paragraphsOf(blocks) {
  return (blocks || []).filter(b => b.kind === "text" && b.source && b.source.trim());
}

/** Blocchi che possono essere un titolo. Il codice propone, l'IA sceglie. */
export function candidatesOf(blocks) {
  const list = [];
  blocks.forEach((b, i) => {
    if (b.kind !== "text" || !b.source) return;
    const t = b.source.trim();
    const line = firstLine(t);
    if (line !== t) return;
    if (t.length > 72) return;
    if (/[.!?…:;,]$/.test(t)) return;
    if (/^[«"“'‘]/.test(t)) return;
    if (/^[\d\s]+$/.test(t)) return;
    const strong = TITLE_HINT.test(t) || ROMAN.test(t) || NUM.test(t) || CAPS.test(t);
    if (!strong && t.length > 45) return;
    list.push({
      id: b.id,
      text: t,
      before: blocks[i - 1] ? firstLine(blocks[i - 1].source || blocks[i - 1].text).slice(0, 60) : "",
      after: blocks[i + 1] ? firstLine(blocks[i + 1].source || blocks[i + 1].text).slice(0, 60) : "",
      strong
    });
  });
  return list;
}

/** Albero: i titoli di livello 1 aprono un capitolo, quelli di livello 2 un
 *  sottocapitolo. Un paragrafo va al sottocapitolo più vicino. */
export function structureOf(blocks) {
  const chapters = [];
  let chapter = null;
  let sub = null;

  for (const b of blocks || []) {
    if (b.kind === "skip") continue;
    /* Un blocco di testo vuoto non è un paragrafo: non entra nell'albero,
     *  così i contatori non cercano un paragrafo che non c'è. */
    if (b.kind === "text" && !(b.source && b.source.trim())) continue;

    if (b.kind === "heading") {
      if (Number(b.level) <= 1 || !chapter) {
        chapter = { id: b.id, title: b.text || "Senza titolo", level: 1, subs: [], paragraphs: [] };
        chapters.push(chapter);
        sub = null;
      } else {
        sub = { id: b.id, title: b.text || "Senza titolo", level: Number(b.level), paragraphs: [] };
        chapter.subs.push(sub);
      }
      continue;
    }

    if (!chapter) {
      chapter = { id: 0, title: "Senza capitolo", level: 1, subs: [], paragraphs: [] };
      chapters.push(chapter);
      sub = null;
    }
    (sub || chapter).paragraphs.push(b);
  }

  return chapters;
}
