/** Il modello al lavoro su un capitolo intero: traduzione con titolo e
 *  proposte, chat che cambia il testo. Un capitolo = una chiamata, tagliata
 *  in pezzi solo se è lungo. */
import { demoFor } from "./store.mjs";
import { italianQuotes, firstVersionProblem } from "./text.mjs";
import { cfg, providerName, memoryBlock } from "./ai.mjs";

const ws = s => String(s || "").trim();

const CHAPTER_CHUNK = 6000;
const MAX_CHUNKS = 3;

/* Taglio a pezzi: solo fra un paragrafo e l'altro, mai dentro. */
function chunksOf(paragraphs) {
  const chunks = [];
  let cur = [];
  let len = 0;
  for (const p of paragraphs) {
    const n = String(p.source || "").length;
    if (cur.length && len + n > CHAPTER_CHUNK && chunks.length < MAX_CHUNKS - 1) {
      chunks.push(cur);
      cur = [];
      len = 0;
    }
    cur.push(p);
    len += n;
  }
  if (cur.length) chunks.push(cur);
  return chunks;
}

const chapterPrompt = ({ title, paragraphs, tail, glossary = [], rules = [], first }) => `Sei l’aiutante di un traduttore umano italiano. Stai traducendo un capitolo di narrativa.

Capitolo: «${title}».

Glossario (inglese -> italiano): ${glossary.map(g => `${g.src} -> ${g.tgt}`).join("; ") || "nessun termine"}.
Usa sempre la parte italiana del glossario. La parte inglese non deve mai comparire nel testo italiano.

${memoryBlock(rules)}

REGOLE DEL CAPITOLO:
- Traduci in italiano ogni paragrafo della lista, uno dopo l’altro, e mantieni lo stesso id.
- Dopo aver tradotto un paragrafo, fermati, rileggi la versione che hai appena scritto e proponi 1 o 2 miglioramenti su QUELLA versione, mai su un’altra.
- La traduzione da sola non basta: le proposte sono il tuo lavoro. Se un paragrafo si può migliorare, proponi almeno una modifica.
- Se un paragrafo ha già un testo italiano, non riscriverlo: "testo":"" e proponi 1 o 2 modifiche su quel testo.
- Stesso tono dall’inizio alla fine; stessi termini per le stesse cose.
- Non aggiungere e non togliere frasi.
- Al massimo 2 proposte per paragrafo, in tutto il capitolo al massimo 10. Scegli le più utili.
- Ogni proposta sostituisce una stringa ESATTA del testo italiano, copiata lettera per lettera. Non inventare stringhe, non mettere puntini di sospensione, né virgolette attorno alle stringhe.
- La frase deve restare corretta dopo la modifica: concordanze, articoli, preposizioni e verbi.
- Virgolette caporali « e »; la virgola e il punto e virgola fuori dalla citazione: «Non lo so», disse.

Rispondi solo con JSON:
{"titolo":"...","paragrafi":[{"id":1,"testo":"..."}],"proposte":[{"id":1,"from":"...","to":"...","why":"una frase"}]}
${first ? "Il titolo del capitolo va tradotto in italiano." : "Non serve il titolo: mettilo vuoto."}

PARAGRAFI (JSON, con l’inglese e il testo italiano se c’è già):
${JSON.stringify(paragraphs.map(p => ({ id: p.id, source: p.source, base: p.base || "" })))}
${tail ? `\nULTIME PAROLE DELLA PARTE PRECEDENTE (per il filo del discorso):\n${tail}` : ""}`;

function stubChapter(paragraphs) {
  const paragrafi = [];
  const proposte = [];
  for (const p of paragraphs) {
    const d = demoFor(p.id);
    paragrafi.push({ id: p.id, testo: d ? d.text : `Testo di prova del paragrafo ${p.id}.` });
    for (const e of (d && d.edits) || []) {
      proposte.push({ id: p.id, from: e.from, to: e.to, why: e.why || "Prova." });
    }
  }
  return { titolo: "", paragrafi, proposte, provider: "demo" };
}

/** Traduce il capitolo. Torna i paragrafi che il modello ha davvero dato:
 *  quelli che mancano restano vuoti e il server li segnala. */
export async function translateChapter({ title, paragraphs, glossary = [], rules = [] }) {
  const c = cfg();
  if (!paragraphs.length) return { titolo: "", paragrafi: [], proposte: [], provider: providerName() };
  if (c.mode === "stub" || !c.key) return stubChapter(paragraphs);

  const chunks = chunksOf(paragraphs);
  const paragrafi = [];
  const proposte = [];
  let titolo = "";
  let tail = "";

  for (let i = 0; i < chunks.length; i++) {
    const chunk = chunks[i];
    const prompt = chapterPrompt({ title, paragraphs: chunk, tail, glossary, rules, first: i === 0 });
    let out = null;
    try {
      out = await callChapter(prompt, c);
    } catch {
      try { out = await callChapter(prompt, c); } catch { out = null; }
    }
    if (!out) continue;

    if (i === 0 && out.titolo) titolo = italianQuotes(ws(out.titolo)).slice(0, 200);

    const got = new Map((Array.isArray(out.paragrafi) ? out.paragrafi : []).map(p => [Number(p.id), p]));
    for (const p of chunk) {
      const res = got.get(p.id);
      const testo = res ? italianQuotes(ws(res.testo)) : "";
      if (testo) paragrafi.push({ id: p.id, testo });
    }
    for (const raw of (Array.isArray(out.proposte) ? out.proposte : [])) {
      if (!raw) continue;
      proposte.push(raw);
    }
    tail = translatedTail(paragrafi, chunk);
  }

  return { titolo, paragrafi, proposte, provider: c.model, chunks: chunks.length };
}

/* La coda delle ultime frasi già tradotte: aiuta a tenere il filo. */
function translatedTail(paragrafi, chunk) {
  const last = [...paragrafi].reverse().find(p => chunk.some(x => x.id === p.id));
  if (!last) return "";
  return String(last.testo || "").slice(-400);
}

/** Il testo di un paragrafo tradotto deve essere italiano e non una copia
 *  dell'originale. Qui si controlla per la prima versione. */
export function checkChapterParagraph(source, text) {
  return firstVersionProblem(source, text);
}

const chatPrompt = ({ title, blocks, selection, message, glossary = [], rules = [], history = [] }) => `Sei l’aiutante di un traduttore umano italiano. State parlando in una chat su un capitolo di narrativa.

Capitolo: «${title}».

Glossario (inglese -> italiano): ${glossary.map(g => `${g.src} -> ${g.tgt}`).join("; ") || "nessun termine"}.

${memoryBlock(rules)}

REGOLE DELLA CHAT:
- Rispondi in italiano, chiaro e breve: massimo 5 frasi.
- Se il traduttore chiede una modifica, la fai tu: metti le sostituzioni in "edits". Il sistema le applica subito.
- Ogni sostituzione ha il paragrafo ("id") e una stringa ESATTA copiata dal testo italiano attuale, lettera per lettera. Massimo 3 sostituzioni per risposta.
- Non riscrivere tutto il capitolo se basta una frase. Non toccare il testo se il traduttore fa solo una domanda.
- Se il traduttore dice una regola valida per tutto il libro, mettila in "regola".
- Virgolette caporali « e »; la virgola fuori dalla citazione: «Non lo so», disse.
- Se la richiesta è ambigua, chiedi in una frase e non cambiare il testo.

Rispondi solo con JSON:
{"answer":"...","edits":[{"id":1,"from":"...","to":"...","why":"una frase"}],"regola":{"text":"...","avoid":"..."}}
Se non cambi il testo: "edits":[]. Se non c’è una regola: "regola":null.

CONVERSAZIONE FINO A ORA:
${history.filter(m => m.role === "you" || m.text).map(m => `${m.role === "you" ? "TRADUTTORE" : "AIUTANTE"}: ${String(m.text || "").slice(0, 500)}`).join("\n") || "(inizio)"}

NUOVO MESSAGGIO DEL TRADUTTORE:
${message}

${selection ? `PARTE SELEZIONATA (${selection.where === "source" ? "originale inglese" : "traduzione italiana"}, paragrafo ${selection.pid}):\n«${selection.text}»` : "Nessuna parte selezionata."}

PARAGRAFI DEL CAPITOLO (JSON):
${JSON.stringify(blocks.map(b => ({ id: b.id, source: b.source, text: b.text })))}`;

/** Chat sul capitolo. Con una selezione il modello guarda il paragrafo scelto
 *  e i vicini; il capitolo intero solo se lo chiede il traduttore. */
export async function chatChapterAbout({ title, blocks, selection, message, glossary = [], rules = [], history = [] }) {
  const c = cfg();
  if (c.mode === "stub" || !c.key) {
    return {
      answer: "Modalità demo: la chat del modello non è attiva. Aggiungi OPENAI_API_KEY nel file .env.",
      edits: [],
      rule: null,
      provider: "demo"
    };
  }

  const total = blocks.reduce((n, b) => n + String(b.text || "").length, 0);
  const wide = /capitolo|intero|intera|tutto|tutta/i.test(message) || total <= 6000;
  let context = blocks;
  if (!wide && blocks.length) {
    const anchor = selection ? blocks.findIndex(b => b.id === Number(selection.pid)) : 0;
    const i = anchor < 0 ? 0 : anchor;
    context = blocks.slice(Math.max(0, i - 1), i + 2);
  }

  const out = await callChapter(chatPrompt({
    title, blocks: context, selection, message, glossary, rules, history
  }), c);

  const edits = (Array.isArray(out.edits) ? out.edits : [])
    .filter(e => e && ws(e.from) && ws(e.to))
    .slice(0, 3)
    .map(e => ({ pid: Number(e.id), from: ws(e.from), to: ws(e.to), why: ws(e.why).slice(0, 240) }))
    .filter(e => Number.isInteger(e.pid));

  const r = out.regola && typeof out.regola === "object" ? out.regola : null;
  return {
    answer: italianQuotes(ws(out.answer)) || "Il modello non ha risposto.",
    edits,
    rule: r && ws(r.text).length >= 3 ? { text: ws(r.text).slice(0, 300), avoid: ws(r.avoid).slice(0, 120) } : null,
    provider: c.model
  };
}

/* Chiamata JSON al modello: stessa forma di ai.mjs, ma con più respiro in uscita. */
async function callChapter(user, c) {
  const r = await fetch(`${c.base}/chat/completions`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${c.key}` },
    body: JSON.stringify({
      model: c.model,
      temperature: 0.2,
      max_tokens: 8000,
      messages: [
        { role: "system", content: "Sei un aiutante di traduzione editoriale italiano. Rispondi solo con JSON valido, nessun testo fuori dal JSON." },
        { role: "user", content: user }
      ]
    })
  });
  if (!r.ok) {
    const text = await r.text().catch(() => "");
    throw Object.assign(new Error(`Il modello non risponde (${r.status}). ${text.slice(0, 160)}`), { status: 502 });
  }
  const data = await r.json();
  const raw = data?.choices?.[0]?.message?.content || "";
  const clean = raw.replace(/^\s*```(?:json)?/i, "").replace(/```\s*$/, "").trim();
  try {
    return JSON.parse(clean);
  } catch {
    const a = clean.indexOf("{");
    const b = clean.lastIndexOf("}");
    if (a >= 0 && b > a) return JSON.parse(clean.slice(a, b + 1));
    throw Object.assign(new Error("Il modello non ha risposto con JSON valido."), { status: 502 });
  }
}
