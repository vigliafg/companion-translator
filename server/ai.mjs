import { demoFor } from "./store.mjs";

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

const vocePrompt = source => `Traduci in italiano questo paragrafo di narrativa.
Mantieni la voce dell’autore, il ritmo e le battute di dialogo.
Rispondi con {"text":"traduzione"}.

TESTO INGLESE:
${source}`;

const termPrompt = (source, base, glossary) => `Sei il Terminologo. Lavori sul testo italiano già scritto.
Glossario (inglese -> italiano): ${glossary.map(g => `${g.src} -> ${g.tgt}`).join("; ") || "nessun termine"}.
Il testo italiano usa solo la parte italiana del glossario. La parte inglese non deve mai comparire.
Se un termine è già corretto, non proporre nulla.

Proponi al massimo 3 modifiche che allineano i termini del glossario.
Ogni modifica sostituisce una stringa ESATTA del testo italiano, copiata lettera per lettera.
Se il termine italiano cambia genere, numero o articolo, includi nella stringa anche l’articolo
o la parola vicina: «il March Hare» -> «la Lepre Marzolina», non «il Lepre Marzolina».
Non inventare stringhe. Non mettere puntini di sospensione né virgolette attorno alle stringhe.
Rispondi con {"edits":[{"from":"...","to":"...","why":"..."}]}. Se non serve nulla: {"edits":[]}.

TESTO ITALIANO:
${base}

TESTO INGLESE (solo per contesto):
${source}`;

const lettPrompt = (source, base) => `Sei il Lettore. Lavori sul testo italiano già scritto.
Proponi al massimo 2 modifiche per rendere più chiare le frasi difficili. Non cambiare il senso.
Ogni modifica sostituisce una stringa ESATTA del testo italiano, copiata lettera per lettera.
Non inventare stringhe. Non mettere puntini di sospensione né virgolette attorno alle stringhe.
Rispondi con {"edits":[{"from":"...","to":"...","why":"..."}]}. Se non serve nulla: {"edits":[]}.

TESTO ITALIANO:
${base}

TESTO INGLESE (solo per contesto):
${source}`;

const scrittPrompt = (source, base, method) => `Sei lo Scrittore. Riscrivi il paragrafo intero in italiano con metodo ${method}.
Non spiegare. Restituisci il paragrafo completo.
Rispondi con {"text":"paragrafo riscritto","why":"una frase sul metodo"}.

TESTO ITALIANO DI PARTENZA:
${base || "(vuoto: traduci dal testo inglese)"}

TESTO INGLESE:
${source}`;

async function callJSON(user, c) {
  const res = await fetch(`${c.base}/chat/completions`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${c.key}`
    },
    body: JSON.stringify({
      model: c.model,
      temperature: 0.4,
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

function demo(id) {
  const d = demoFor(id);
  if (!d) {
    throw Object.assign(new Error("Demo disponibile solo per i paragrafi 3, 4, 5. Aggiungi OPENAI_API_KEY in .env per gli altri."), { status: 400 });
  }
  return {
    voce: d.voce,
    term: d.term || [],
    lett: d.lett || [],
    scritt: d.scritt || null
  };
}

export async function runHelpers({ id, source, base, glossary, method = "idiomatico" }) {
  const c = cfg();
  if (c.mode === "stub" || !c.key) return { ...demo(id), provider: "demo" };

  const voce = base
    ? { text: base }
    : await callJSON(vocePrompt(source), c).then(r => ({ text: ws(r.text) }));
  const text = ws(voce.text);
  if (!text) throw new Error("La Voce dell’autore non ha restituito testo.");

  const [term, lett, scritt] = await Promise.all([
    callJSON(termPrompt(source, text, glossary), c).catch(() => ({ edits: [] })),
    callJSON(lettPrompt(source, text), c).catch(() => ({ edits: [] })),
    callJSON(scrittPrompt(source, text, method), c).catch(() => null)
  ]);

  return {
    voce: text,
    term: Array.isArray(term.edits) ? term.edits : [],
    lett: Array.isArray(lett.edits) ? lett.edits : [],
    scritt: scritt && ws(scritt.text) ? { text: ws(scritt.text), why: ws(scritt.why) } : null,
    provider: c.model
  };
}
