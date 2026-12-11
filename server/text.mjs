/** Punteggiatura delle citazioni per il testo italiano.
 *  Il modello a volte restituisce virgolette dritte o spaiate: qui diventano
 *  caporali « » con la virgola al posto giusto. */

const isPunctOutside = c => c === "," || c === ";" || c === ":";

export function italianQuotes(input) {
  const s = String(input ?? "");
  if (!s) return s;

  let depth = 0;
  let out = "";

  for (let i = 0; i < s.length; i++) {
    const ch = s[i];

    if (ch === "«") { depth = 1; out += ch; continue; }
    if (ch === "»") { depth = 0; out += ch; continue; }
    if (ch === "“") { depth = 1; out += "«"; continue; }
    if (ch === "”") {
      depth = 0;
      out = closeQuote(out);
      continue;
    }

    if (ch === '"') {
      if (depth === 1) {
        depth = 0;
        out = closeQuote(out);
      } else {
        depth = 1;
        out += "«";
      }
      continue;
    }

    out += ch;
  }

  if (depth === 1) out += "»";
  return out;
}

/** Chiude la citazione. La virgola e il punto e virgola restano fuori:
 *  «Non lo so», disse. */
function closeQuote(out) {
  const last = out.slice(-1);
  if (isPunctOutside(last)) return out.slice(0, -1) + "»" + last;
  return out + "»";
}

/** Ripara una lista di modifiche: stringhe e motivi. */
export function fixEdits(list) {
  return (Array.isArray(list) ? list : []).map(e => (e ? {
    ...e,
    from: italianQuotes(e.from),
    to: italianQuotes(e.to),
    why: italianQuotes(e.why)
  } : e));
}
