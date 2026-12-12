import { demoFor } from "./store.mjs";
import { italianQuotes, fixEdits, firstVersionProblem } from "./text.mjs";

const ws = s => String(s || "").trim();

function cfg() {
  return {
    key: ws(process.env.OPENAI_API_KEY),
    base: (ws(process.env.OPENAI_BASE_URL) || "https://api.openai.com/v1").replace(/\/+$/, ""),
    model: ws(process.env.OPENAI_MODEL) || "gpt-4o-mini",
    mode: ws(process.env.AI_PROVIDER) || "openai"
  };
}

export function providerName() {
  const c = cfg();
  if (c.mode === "stub" || !c.key) return "stub";
  return c.model;
}

const SYS = "Sei un aiutante di traduzione editoriale italiano. Rispondi solo con JSON valido, nessun testo fuori dal JSON.";

/* ------------------------------------------------------ memoria del libro */

/** Le regole del libro vanno in ogni prompt: valgono per tutti i paragrafi. */
const memoryBlock = (rules = []) => rules.length
  ? `Memoria del libro (regole del traduttore umano, valgono per tutti i capitoli):\n${rules.map((r, i) => `${i + 1}. ${r.text}${r.avoid ? ` Non usare mai «${r.avoid}».` : ""}`).join("\n")}\nSono vincoli fissi: rispettali anche se ti sembrano strani.`
  : "Memoria del libro: nessuna regola.";

/* ------------------------------------------------------ l'aiutante unico */

const helperPrompt = (source, base, glossary, rules = []) => `Sei l’aiutante di un traduttore umano italiano. Lavori su un paragrafo di narrativa.

Guarda il paragrafo da tre angoli e scegli quello giusto per ogni modifica:
- "letterale": fedeltà all’inglese, niente aggiunte, niente tagli;
- "idiomatico": italiano naturale, ordine di parole e modi di dire comuni;
- "voce": ritmo, tono e battute dell’autore.

Glossario (inglese -> italiano): ${glossary.map(g => `${g.src} -> ${g.tgt}`).join("; ") || "nessun termine"}.
Usa sempre la parte italiana del glossario. La parte inglese non deve mai comparire nel testo italiano.

${memoryBlock(rules)}

Se il termine italiano cambia genere, numero o articolo, includi nella stringa anche la parola vicina:
«il March Hare» -> «la Lepre Marzolina», non «il Lepre Marzolina».

Se il testo italiano è vuoto, scrivi la prima versione completa in "text" e poi rileggila:
le modifiche vanno proposte su quella versione, non su un’altra.
Se il testo italiano c’è già, non riscriverlo: {"text":""} e proponi le modifiche su quel testo.
Proponi sempre almeno una modifica se c’è qualcosa da migliorare: è il lavoro per cui sei qui.

Proponi al massimo 4 modifiche. Ognuna sostituisce una stringa ESATTA del testo italiano,
copiata lettera per lettera. Non inventare stringhe. Non mettere puntini di sospensione
né virgolette attorno alle stringhe.

La frase italiana deve restare corretta dopo la modifica. Rileggi la frase intera:
concordanze, articoli, preposizioni e verbi devono reggere. Non togliere un verbo o una
parola necessaria. Esempio da non fare: «molto stanca di stare seduta» -> «molto stanca
di seduta». Se la stringa da sostituire comincia con un infinito (stare, sedere, andare),
anche la sostituzione deve cominciare con un infinito o con un nome.

Per le citazioni e le battute usa solo le virgolette caporali « e ». Non usare mai
le virgolette dritte ("). Ogni citazione che apri la chiudi nello stesso paragrafo.
La virgola e il punto e virgola vanno fuori dalla citazione: «Non lo so», disse.

Rispondi con:
{"text":"...","edits":[{"kind":"letterale","from":"...","to":"...","why":"una frase"}]}
Se non serve nulla: {"text":"...","edits":[]}.

TESTO ITALIANO DI PARTENZA:
${base || "(vuoto)"}

TESTO INGLESE:
${source}`;

export async function runHelpers({ id, source, base, glossary = [], rules = [] }) {
  const c = cfg();
  if (c.mode === "stub" || !c.key) {
    const d = demoFor(id);
    if (!d) {
      throw Object.assign(new Error("Demo disponibile solo per i paragrafi 3, 4, 5. Aggiungi OPENAI_API_KEY in .env per gli altri."), { status: 400 });
    }
    return { text: base ? "" : d.text, edits: d.edits || [], provider: "demo" };
  }
  const prompt = helperPrompt(source, base, glossary, rules);
  const out = await callJSON(prompt, c);
  const text = italianQuotes(ws(out.text));

  if (base.trim()) return { text, edits: fixEdits(out.edits), provider: c.model };

  // Prima versione: se non è una traduzione vera, la chiedo di nuovo una volta.
  const bad = firstVersionProblem(source, text);
  if (!bad) return { text, edits: fixEdits(out.edits), provider: c.model };

  const retry = `${prompt}

ATTENZIONE: il tentativo precedente non andava bene. ${bad}
Riscrivi ora TUTTO il paragrafo in italiano, frase per frase. Non copiare l’inglese.
Non lasciare parole inglesi, salvo i nomi propri.`;
  const again = await callJSON(retry, c);
  const text2 = italianQuotes(ws(again.text));
  const bad2 = firstVersionProblem(source, text2);
  if (bad2) {
    throw Object.assign(
      new Error(`L’aiutante non ha tradotto il paragrafo. ${bad2} Riprova con «Chiedi di nuovo».`),
      { status: 502 }
    );
  }
  return { text: text2, edits: fixEdits(again.edits), provider: c.model };
}

/* ------------------------------------------------------ domande su una parte */

const askPrompt = ({ source, base, selection, question, where, glossary = [], rules = [] }) => `Sei l’aiutante di un traduttore umano italiano. Lavori su un paragrafo di narrativa.
Il traduttore ha selezionato una parte di testo e ti fa una domanda.

Glossario (inglese -> italiano): ${glossary.map(g => `${g.src} -> ${g.tgt}`).join("; ") || "nessun termine"}.
La parte italiana del glossario va usata sempre; la parte inglese non compare mai nell’italiano.

${memoryBlock(rules)}

PARTE SELEZIONATA (${where === "source" ? "originale inglese" : "traduzione italiana"}):
«${selection}»

DOMANDA DEL TRADUTTORE:
${question || "Questa parte si può rendere meglio in italiano?"}

Rispondi in italiano, chiaro e breve: massimo 4 frasi. Non riscrivere tutto il paragrafo.
Se la parte selezionata è nella traduzione e si può migliorare, aggiungi una proposta di
sostituzione: la stringa esatta da cambiare e la nuova versione, con una frase di motivo.
Se non serve cambiare testo, "proposta": null.
La proposta deve essere coerente con la risposta: se dici che la parte va bene, non proporre
una sostituzione. Una proposta sola per risposta.
Usa solo le virgolette caporali « e »; mai le virgolette dritte.

Rispondi con:
{"answer":"...","proposta":{"from":"...","to":"...","why":"..."}}

TESTO ITALIANO ATTUALE:
${base || "(vuoto)"}

TESTO INGLESE:
${source}`;

export async function askAbout({ source, base, selection, question, where, glossary, rules }) {
  const c = cfg();
  if (c.mode === "stub" || !c.key) {
    return { answer: "Modalità demo: la risposta del modello non è attiva.", from: "", to: "", why: "", provider: "demo" };
  }
  const out = await callJSON(askPrompt({ source, base, selection, question, where, glossary, rules }), c);
  const p = out.proposta && typeof out.proposta === "object" ? out.proposta : null;
  let from = p ? italianQuotes(ws(p.from)) : "";
  let to = p ? italianQuotes(ws(p.to)) : "";
  if (!from || !to || from === to || !base.includes(from)) { from = ""; to = ""; }
  return {
    answer: italianQuotes(ws(out.answer)) || "Il modello non ha risposto.",
    from,
    to,
    why: from ? ws(p.why).slice(0, 240) : "",
    provider: c.model
  };
}

/* ------------------------------------------------------ chat con l'aiutante */

const chatPrompt = ({ source, base, rules = [], glossary = [], history = [], message }) => `Sei l’aiutante di un traduttore umano italiano. State parlando in una chat, su un paragrafo di narrativa.

Glossario (inglese -> italiano): ${glossary.map(g => `${g.src} -> ${g.tgt}`).join("; ") || "nessun termine"}.
La parte italiana del glossario va usata sempre; la parte inglese non compare mai nell’italiano.

${memoryBlock(rules)}

REGOLE DELLA CHAT:
- Rispondi in italiano, chiaro e breve: massimo 5 frasi. Niente elenchi lunghi.
- Se il traduttore chiede una modifica del testo, la fai tu: metti le sostituzioni in "edits". Il sistema le applica subito al testo, anche se il paragrafo è già approvato.
- Ogni sostituzione cambia una stringa ESATTA copiata dal testo italiano attuale, lettera per lettera. Massimo 3 sostituzioni per risposta.
- Non riscrivere tutto il paragrafo se basta una frase. Non toccare il testo se il traduttore fa solo una domanda.
- Se il traduttore dice una regola valida per tutto il libro (un nome, un termine, un divieto), mettila in "regola", oltre a rispondere. Altrimenti "regola": null.
- In "avoid" metti solo una parola o una frase che non deve mai comparire nel testo, per intero. Se il nome corretto è «Gatto del Cheshire», "avoid" è vuoto: «Gatto» da solo non è un errore. Esempio buono: testo «Cappellaio Matto» vietato, "avoid":"Cappellaio Matto".
- Usa solo le virgolette caporali « e »; mai le virgolette dritte. La virgola va fuori dalla citazione: «Non lo so», disse.
- Se la richiesta è ambigua, chiedi in una frase e non cambiare il testo.

Rispondi con:
{"answer":"...","edits":[{"from":"...","to":"...","why":"una frase"}],"regola":{"text":"...","avoid":"..."}}
Se non cambi il testo: "edits":[]. Se non c’è una regola: "regola":null.

CONVERSAZIONE FINO A ORA:
${history.filter(m => m.role === "you" || m.text).map(m => `${m.role === "you" ? "TRADUTTORE" : "AIUTANTE"}: ${String(m.text || "").slice(0, 600)}`).join("\n") || "(inizio)"}

NUOVO MESSAGGIO DEL TRADUTTORE:
${message}

TESTO ITALIANO ATTUALE:
${base || "(vuoto)"}

TESTO INGLESE:
${source}`;

export async function chatAbout({ source, base, rules, glossary, history, message }) {
  const c = cfg();
  if (c.mode === "stub" || !c.key) {
    return {
      answer: "Modalità demo: la chat del modello non è attiva. Aggiungi OPENAI_API_KEY nel file .env.",
      edits: [],
      rule: null,
      provider: "demo"
    };
  }
  const out = await callJSON(chatPrompt({ source, base, rules, glossary, history, message }), c);
  const edits = (Array.isArray(out.edits) ? out.edits : [])
    .filter(e => e && ws(e.from) && ws(e.to))
    .slice(0, 3)
    .map(e => ({ from: ws(e.from), to: ws(e.to), why: ws(e.why).slice(0, 240) }));
  const r = out.regola && typeof out.regola === "object" ? out.regola : null;
  const rule = r && ws(r.text).length >= 3
    ? { text: ws(r.text).slice(0, 300), avoid: ws(r.avoid).slice(0, 120) }
    : null;
  return {
    answer: ws(out.answer) || "Il modello non ha risposto.",
    edits,
    rule,
    provider: c.model
  };
}

/* ------------------------------------------------------ struttura del libro */

const outlinePrompt = candidates => `Sei un analista di struttura editoriale. Ti do i blocchi candidati di un libro, in ordine di lettura.

Scegli quali sono titoli e di che livello:
- 1: capitolo, parte, libro;
- 2: sottocapitolo o sezione;
- 3: sottosezione.

Non sono titoli: battute di dialogo, numeri di pagina, righe di indice, righe ripetute a ogni pagina.
Se un blocco non è un titolo, non scriverlo nella risposta.

Rispondi con {"headings":[{"id":12,"level":1}]}. Se nessuno è un titolo: {"headings":[]}.

BLOCCHI CANDIDATI (JSON):
${JSON.stringify(candidates.map(x => ({ id: x.id, text: x.text, before: x.before, after: x.after })))}`;

export async function analyzeStructure(candidates) {
  const c = cfg();
  if (!candidates.length) return { headings: [], provider: providerName() };

  if (c.mode === "stub" || !c.key) {
    const headings = candidates
      .filter(x => x.strong)
      .map(x => ({ id: x.id, level: /^(?:capitolo|parte|libro|chapter|part|book)\b/i.test(x.text) ? 1 : 2 }));
    return { headings, provider: "demo" };
  }

  const out = await callJSON(outlinePrompt(candidates), c);
  const headings = (Array.isArray(out.headings) ? out.headings : [])
    .map(h => ({ id: Number(h.id), level: Math.min(3, Math.max(1, Number(h.level) || 1)) }))
    .filter(h => candidates.some(x => x.id === h.id));
  return { headings, provider: c.model };
}

/* ------------------------------------------------------ chiamata al modello */

async function callJSON(user, c) {
  const res = await fetch(`${c.base}/chat/completions`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${c.key}`
    },
    body: JSON.stringify({
      model: c.model,
      temperature: 0.3,
      messages: [{ role: "system", content: SYS }, { role: "user", content: user }]
    }),
    signal: AbortSignal.timeout(90_000)
  });
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(`Il modello ha risposto ${res.status}. ${body.slice(0, 200)}`);
  }
  const data = await res.json();
  const raw = data?.choices?.[0]?.message?.content || "";
  return parseJSON(raw);
}

function parseJSON(raw) {
  let t = raw.trim();
  t = t.replace(/^```(?:json)?/i, "").replace(/```$/, "").trim();
  const a = t.indexOf("{"), b = t.lastIndexOf("}");
  if (a < 0 || b < a) throw new Error("Risposta del modello senza JSON.");
  return JSON.parse(t.slice(a, b + 1));
}
