
const ws = s => String(s || "").trim();

export function cfg() {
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
export const memoryBlock = (rules = []) => rules.length
  ? `Memoria del libro (regole del traduttore umano, valgono per tutti i capitoli):\n${rules.map((r, i) => `${i + 1}. ${r.text}${r.avoid ? ` Non usare mai «${r.avoid}».` : ""}`).join("\n")}\nSono vincoli fissi: rispettali anche se ti sembrano strani.`
  : "Memoria del libro: nessuna regola.";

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
