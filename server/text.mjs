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

/* ------------------------------------------------------ prima versione */

const wordsOf = t => String(t ?? "").toLowerCase().match(/[\p{L}\p{N}’']+/gu) || [];

const EN_STOP = new Set(("the and she he his her was were is are that for how to of it in with you they but on at this what from not had have said cried been would could did do so as by if or no yes my me we us your their them there here then than into about when which who").split(" "));
const IT_STOP = new Set(("il lo la i gli le un uno una di che per con non è e a in del della dei delle al alla si mi ti ci sono era ho ha ma più come questo questa quando perché anche poi già mai sua suo lei lui nel sulla").split(" "));

/** Controlla la prima versione prima di salvarla come testo del paragrafo.
 *  Torna null se va bene, altrimenti il motivo del rifiuto. */
export function firstVersionProblem(source, text) {
  const tw = wordsOf(text);
  const sw = wordsOf(source);
  if (!tw.length) return "La prima versione è vuota.";
  if (!sw.length) return null;

  const whole = ` ${tw.join(" ")} `;
  if (` ${sw.join(" ")} `.includes(whole)) {
    return "La prima versione ripete una parte dell’originale inglese.";
  }
  if (tw.length / sw.length < 0.5) {
    return `La prima versione è troppo corta: ${tw.length} parole su ${sw.length} dell’originale.`;
  }

  let en = 0;
  let it = 0;
  for (const w of tw) {
    if (EN_STOP.has(w)) en++;
    if (IT_STOP.has(w)) it++;
  }
  if (en >= 2 && it === 0) return "La prima versione è in inglese, non in italiano.";
  return null;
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
