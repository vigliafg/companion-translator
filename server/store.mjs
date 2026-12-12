import fs from "node:fs";
import path from "node:path";
import { structureOf, paragraphsOf, candidatesOf, splitText } from "./document.mjs";
import { italianQuotes, firstVersionProblem } from "./text.mjs";
import { docxParagraphs } from "./docx.mjs";

const ROOT = path.resolve(import.meta.dirname, "..");
const DATA = path.join(ROOT, "data");
const STATE = path.join(DATA, "state.json");
const DOC = path.join(DATA, "document.json");
const SEED = path.join(DATA, "project.json");
const BACKUPS = path.join(DATA, "backups");

export const HELPERS = {
  ai: { name: "Aiutante", short: "Aiutante", color: "#7A4E7E", cls: "a", sign: "A" }
};

let doc = readDoc();
let state = readState();
let byId = new Map();
let paras = [];
let chapters = [];
let where = new Map();
reindex();

function readDoc() {
  for (const f of [DOC, SEED]) {
    try {
      const d = JSON.parse(fs.readFileSync(f, "utf8"));
      if (d && Array.isArray(d.blocks)) {
        if (!Array.isArray(d.rules)) d.rules = [];
        return d;
      }
    } catch {}
  }
  return { title: "Senza titolo", from: "EN", to: "IT", blocks: [], glossary: [] };
}

function reindex() {
  paras = paragraphsOf(doc.blocks);
  byId = new Map(paras.map(p => [p.id, p]));
  chapters = structureOf(doc.blocks);
  where = new Map();
  for (const c of chapters) {
    const tag = { chapter: c.title, sub: null };
    for (const p of c.paragraphs) where.set(p.id, tag);
    for (const s of c.subs) {
      for (const p of s.paragraphs) where.set(p.id, { chapter: c.title, sub: s.title });
    }
  }
  for (const p of paras) if (!state.paragraphs[p.id]) state.paragraphs[p.id] = blank(p.id);
}

function blank(id) {
  return { id, base: "", edits: [], handed: false, approved: false, manual: false, askedFor: "", sig: [], notes: [], chat: [], history: [], future: [] };
}

function readState() {
  try {
    const raw = JSON.parse(fs.readFileSync(STATE, "utf8"));
    if (raw && raw.paragraphs) {
      for (const e of Object.values(raw.paragraphs)) {
        delete e.writer;
        if (!("manual" in e)) e.manual = false;
        if (!Array.isArray(e.chat)) e.chat = [];
        if (!Array.isArray(e.history)) e.history = [];
        if (!Array.isArray(e.future)) e.future = [];
        for (const ed of e.edits || []) {
          ed.h = "ai";
          if (!["letterale", "idiomatico", "voce"].includes(ed.kind)) ed.kind = "idiomatico";
        }
      }
      return raw;
    }
  } catch {}
  return { paragraphs: {} };
}

function persist() {
  fs.mkdirSync(DATA, { recursive: true });
  const tmp = STATE + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(state, null, 2));
  fs.renameSync(tmp, STATE);
}

function persistDoc() {
  fs.mkdirSync(DATA, { recursive: true });
  const tmp = DOC + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(doc, null, 2));
  fs.renameSync(tmp, DOC);
}

export function httpError(status, message) {
  const e = new Error(message);
  e.status = status;
  return e;
}

export function entry(id) {
  const p = byId.get(Number(id));
  if (!p) throw httpError(404, "Paragrafo non trovato.");
  if (!state.paragraphs[id]) state.paragraphs[id] = blank(p.id);
  return state.paragraphs[id];
}

/* ------------------------------------------------ cronologia: annulla e ripeti */

const SNAP = ["base", "edits", "handed", "approved", "manual", "askedFor", "sig"];
const HIST_MAX = 20;

function snapOf(e) {
  const s = {};
  for (const k of SNAP) s[k] = structuredClone(e[k] ?? (k === "edits" || k === "sig" ? [] : ""));
  return s;
}

function restoreSnap(e, s) {
  for (const k of SNAP) e[k] = structuredClone(s[k]);
}

/** Salva lo stato prima di un cambio. Chi cambia lo dice: «tu» o «aiutante». */
function pushHistory(e, what, who = "tu") {
  e.history = e.history || [];
  e.history.push({ at: new Date().toISOString(), who, what, snap: snapOf(e) });
  if (e.history.length > HIST_MAX) e.history.shift();
  e.future = [];
}

export function undo(id) {
  const e = entry(id);
  if (!(e.history || []).length) throw httpError(409, "Niente da annullare.");
  const last = e.history.pop();
  e.future = e.future || [];
  e.future.push({ at: new Date().toISOString(), who: "tu", what: last.what, snap: snapOf(e) });
  if (e.future.length > HIST_MAX) e.future.shift();
  restoreSnap(e, last.snap);
  persist();
  return view(id);
}

export function redo(id) {
  const e = entry(id);
  if (!(e.future || []).length) throw httpError(409, "Niente da ripetere.");
  const next = e.future.pop();
  e.history = e.history || [];
  e.history.push({ at: new Date().toISOString(), who: "tu", what: next.what, snap: snapOf(e) });
  if (e.history.length > HIST_MAX) e.history.shift();
  restoreSnap(e, next.snap);
  persist();
  return view(id);
}

/* ------------------------------------------------------------ calcolo */

export function render(e) {
  let parts = [{ t: e.base }];

  for (const ed of e.edits.filter(x => x.st === "acc")) {
    let done = false;
    const next = [];
    for (const p of parts) {
      if (done || p.src) { next.push(p); continue; }
      const i = p.t.indexOf(ed.from);
      if (i < 0) { next.push(p); continue; }
      done = true;
      if (i > 0) next.push({ t: p.t.slice(0, i) });
      next.push({ t: ed.to, src: ed.h, editId: ed.id });
      const rest = p.t.slice(i + ed.from.length);
      if (rest) next.push({ t: rest });
    }
    if (!done) ed.st = "sup";
    parts = next;
  }

  const text = parts.map(p => p.t).join("");
  const src = [];
  const eid = [];
  for (const p of parts) for (let i = 0; i < p.t.length; i++) { src.push(p.src || null); eid.push(p.editId || null); }

  // Firme: pezzi toccati a mano restano colorati anche dopo una correzione.
  for (const s of (e.sig || [])) {
    let from = 0;
    for (;;) {
      const i = text.indexOf(s, from);
      if (i < 0) break;
      for (let k = i; k < i + s.length; k++) if (!src[k]) src[k] = "ai";
      from = i + s.length;
    }
  }

  const pend = new Array(text.length).fill(null);
  const live = [];
  for (const ed of e.edits.filter(x => x.st === "pend")) {
    const i = text.indexOf(ed.from);
    if (i < 0) { ed.st = "sup"; continue; }
    live.push(ed);
    for (let k = i; k < i + ed.from.length; k++) {
      const hit = pend[k];
      pend[k] = { ids: [...new Set([...(hit ? hit.ids : []), ed.id])] };
    }
  }

  const segs = [];
  let i = 0;
  while (i < text.length) {
    let j = i + 1;
    const same = (a, b) => (a ? a.ids.join() : "") === (b ? b.ids.join() : "");
    while (j < text.length && src[j] === src[i] && same(pend[j], pend[i]) && eid[j] === eid[i]) j++;
    const seg = { t: text.slice(i, j) };
    if (src[i]) seg.src = src[i];
    if (eid[i]) seg.editId = eid[i];
    if (pend[i]) { seg.pend = true; seg.ids = pend[i].ids; }
    segs.push(seg);
    i = j;
  }

  return { text, segs, live };
}

export function view(id, checksFor) {
  const e = entry(id);
  const p = byId.get(Number(id));
  const { text, segs, live } = render(e);
  const open = e.edits.filter(x => x.st === "pend").length;
  const status = e.approved ? "approved" : e.handed ? "handed" : open ? "draft" : text ? "ready" : "empty";
  return {
    id: e.id,
    status,
    text,
    segs,
    open,
    manual: e.manual,
    where: where.get(Number(id)) || null,
    edits: e.edits.map(x => ({ id: x.id, h: x.h, kind: x.kind, from: x.from, to: x.to, why: x.why, warn: x.warn || null, st: x.st })),
    openEdits: live.map(x => ({ id: x.id, h: x.h, kind: x.kind, from: x.from, to: x.to, why: x.why, warn: x.warn || null })),
    handed: e.handed,
    canAsk: shouldAsk(id),
    notes: (e.notes || []).map(n => ({ id: n.id, where: n.where, selection: n.selection, question: n.question, answer: n.answer, from: n.from, to: n.to, why: n.why, st: n.st, at: n.at })),
    chat: chat(id),
    approved: e.approved,
    history: (e.history || []).map(h => ({ at: h.at, who: h.who, what: h.what })),
    canUndo: (e.history || []).length > 0,
    canRedo: (e.future || []).length > 0,
    checks: checksFor ? checksFor(e, p, text, open, doc.glossary || [], doc.rules || []) : [],
    words: text.trim() ? text.trim().split(/\s+/).length : 0
  };
}

/* ------------------------------------------------------ contatori dell'albero */

function leafOf(p) {
  const v = view(p.id);
  return {
    id: p.id,
    source: p.source || "",
    label: (v.text || p.source || "").replace(/\s+/g, " ").slice(0, 64),
    status: v.status,
    approved: v.approved,
    words: v.words
  };
}

function rollup(node) {
  const subs = (node.subs || []).map(rollup);
  const leaves = (node.paragraphs || []).map(leafOf);
  const items = [...leaves, ...subs.flatMap(s => s.items)];
  const approved = items.filter(i => i.approved).length;
  const total = items.length;
  const words = items.reduce((n, i) => n + i.words, 0);
  const status = total === 0 ? "empty"
    : approved === total ? "done"
      : items.some(i => i.status !== "empty") ? "working" : "todo";
  return {
    id: node.id,
    title: node.title,
    level: node.level,
    approved,
    total,
    words,
    status,
    paragraphs: leaves,
    subs,
    items
  };
}

export function summary() {
  return {
    title: doc.title,
    name: doc.name || "",
    from: doc.from,
    to: doc.to,
    author: doc.author || "",
    glossary: doc.glossary || [],
    helpers: HELPERS,
    chapters: chapters.map(rollup),
    document: {
      name: doc.name || doc.title || "",
      blocks: doc.blocks.length,
      paragraphs: paras.length,
      imported: fs.existsSync(DOC),
      candidates: candidatesOf(doc.blocks).length
    }
  };
}

export function progress() {
  const all = paras.map(p => view(p.id));
  return { approved: all.filter(v => v.approved).length, total: all.length };
}

/* ------------------------------------------------------------ testo */

function clean(s) {
  let t = String(s ?? "").trim();
  for (let i = 0; i < 3; i++) {
    t = t.replace(/^(?:\.{2,}|…)+\s*/, "").replace(/\s*(?:\.{2,}|…)+$/, "")
      .replace(/^["'“”‘’\s]+/, "").replace(/["'“”‘’\s]+$/, "");
  }
  return t.trim();
}

const KINDS = ["letterale", "idiomatico", "voce"];

/* Guardia grammaticale: ferma le modifiche che rompono la frase.
 * Esempio vero: «molto stanca di stare seduta» -> «molto stanca di seduta». */
const NEEDS_VERB = new Set(["di", "a", "da", "in", "con", "su", "per", "tra", "fra", "senza", "che", "prima", "dopo", "nel", "al", "del", "della", "dello"]);
const INFINITIVE = /^[a-zà-ù]+(?:are|ere|ire|rre)\b/i;
const DANGLING = /(?:^|\s)(di|a|da|in|con|su|per|tra|fra|che|e|o|ma|il|la|lo|gli|le|un|una)$/i;

export function guardEdit(base, from, to) {
  const i = base.indexOf(from);
  const prev = (base.slice(0, Math.max(0, i)).trimEnd().match(/([\p{L}]+)$/u) || [])[1] || "";
  if (INFINITIVE.test(from) && !INFINITIVE.test(to) && NEEDS_VERB.has(prev.toLowerCase())) {
    return `Dopo «${prev}» serve un verbo: la frase resterebbe senza. Tieni l’infinito nella proposta.`;
  }
  if (DANGLING.test(to.trim())) {
    return "La proposta finisce con una parola che ha bisogno di seguito.";
  }
  return null;
}

const stripOuter = s => String(s || "").trim().replace(/^«\s*/, "").replace(/\s*»$/, "").trim();

/** Il modello a volte mette le virgolette attorno alla stringa. Cerco la stringa
 *  nel testo, con e senza caporali, e torno quella che esiste davvero. */
function resolveFrom(base, from) {
  for (const c of [from, stripOuter(from)]) {
    if (c && base.includes(c)) return { text: c, stripped: c !== from };
  }
  return null;
}

/** L'aiutante parte da solo quando apri un paragrafo, se c'è qualcosa da fare. */
export function shouldAsk(id) {
  const e = entry(id);
  if (e.approved || e.handed) return false;
  if (!e.base.trim()) return true;
  if (e.edits.some(x => x.st === "pend")) return false;
  return e.askedFor !== e.base;
}

export function suggestionsMerged(id, out) {
  const e = entry(id);
  compact(e);
  pushHistory(e, "proposte dell’aiutante", "aiutante");
  const fresh = italianQuotes(String(out.text || "").trim());
  if (!e.base.trim()) {
    const bad = firstVersionProblem(byId.get(Number(e.id))?.source || "", fresh);
    if (bad) throw httpError(502, `L’aiutante non ha tradotto il paragrafo. ${bad} Riprova con «Chiedi di nuovo».`);
    e.base = fresh;
    e.manual = false;
  }
  e.edits = e.edits.filter(x => x.st !== "pend");

  const list = [];
  for (const raw of (Array.isArray(out.edits) ? out.edits : [])) {
    if (!raw || list.length >= 4) continue;
    const from = clean(italianQuotes(raw.from));
    if (!from) continue;
    const hit = resolveFrom(e.base, from);
    if (!hit) continue;
    let to = clean(italianQuotes(raw.to));
    if (hit.stripped) to = stripOuter(to);
    if (!to || hit.text === to) continue;
    if ((doc.glossary || []).some(g => to.toLowerCase().includes(g.src.toLowerCase()))) continue;
    list.push({
      from: hit.text,
      to,
      why: String(italianQuotes(raw.why) || "").slice(0, 240),
      kind: KINDS.includes(raw.kind) ? raw.kind : "idiomatico",
      warn: guardEdit(e.base, hit.text, to)
    });
  }

  e.askedFor = e.base;

  list.forEach((x, i) => e.edits.push({
    id: `ai-${Date.now().toString(36)}-${i}`,
    h: "ai",
    kind: x.kind,
    from: x.from,
    to: x.to,
    why: x.why,
    warn: x.warn || null,
    st: "pend"
  }));

  persist();
  return view(id);
}

export function decide(id, editId, action) {
  const e = entry(id);
  const ed = e.edits.find(x => x.id === editId);
  if (!ed) throw httpError(404, "Proposta non trovata.");
  if (action === "undo") {
    if (!["acc", "rej"].includes(ed.st)) throw httpError(409, "Questa proposta non è stata decisa.");
    pushHistory(e, "annulla la decisione");
    ed.st = "pend";
    persist();
    return view(id);
  }
  if (!["accept", "reject"].includes(action)) throw httpError(400, "Azione non valida.");
  if (action === "accept" && ed.warn) throw httpError(409, ed.warn);
  if (e.handed && !e.approved) throw httpError(409, "Paragrafo consegnato. Riapri le decisioni.");
  /* Decidere su un paragrafo approvato lo riapre: l'approvazione torna con «Annulla». */
  pushHistory(e, e.approved ? "decidi un paragrafo approvato"
    : action === "accept" ? "accetta una proposta" : "rifiuta una proposta");
  if (e.approved) { e.approved = false; e.handed = false; }
  if (action === "accept") {
    ed.st = "acc";
    const { text } = render(e);
    const start = text.indexOf(ed.to);
    const span = start < 0 ? null : { start, end: start + ed.to.length };
    for (const other of e.edits) {
      if (other === ed || other.st !== "pend" || !span) continue;
      const i = text.indexOf(other.from);
      if (i >= 0 && i < span.end && span.start < i + other.from.length) other.st = "sup";
    }
  } else {
    ed.st = "rej";
  }
  persist();
  return view(id);
}

/** Accetta o rifiuta tutte le proposte aperte. Le proposte fermate dai
 *  controlli restano aperte: il traduttore le guarda una per una. */
export function decideAll(id, action) {
  const e = entry(id);
  if (e.handed && !e.approved) throw httpError(409, "Paragrafo consegnato. Riapri le decisioni.");
  if (!["accept", "reject"].includes(action)) throw httpError(400, "Azione non valida.");
  const pend = e.edits.filter(x => x.st === "pend");
  if (!pend.length) throw httpError(409, "Nessuna proposta aperta.");
  pushHistory(e, e.approved ? "decidi tutte su un paragrafo approvato"
    : action === "accept" ? "accetta tutte le proposte" : "rifiuta tutte le proposte");
  if (e.approved) { e.approved = false; e.handed = false; }
  let decided = 0, skipped = 0;
  for (const ed of pend) {
    if (action === "reject") { ed.st = "rej"; decided++; continue; }
    if (ed.warn) { skipped++; continue; }
    ed.st = "acc";
    const { text } = render(e);
    const start = text.indexOf(ed.to);
    const span = start < 0 ? null : { start, end: start + ed.to.length };
    for (const other of e.edits) {
      if (other === ed || other.st !== "pend" || !span) continue;
      const i = text.indexOf(other.from);
      if (i >= 0 && i < span.end && span.start < i + other.from.length) other.st = "sup";
    }
    decided++;
  }
  persist();
  return { ...view(id), decided, skipped };
}

/** Se non ci sono proposte aperte, il testo mostrato diventa la base.
 *  Così le modifiche già accettate non restano appese e una nuova proposta
 *  trova sempre il testo che il traduttore vede. Senza proposte aperte non
 *  si perde niente. */
function compact(e) {
  if (!(e.edits || []).length) return;
  if (e.edits.some(x => x.st === "pend")) return;
  const text = render(e).text;
  absorb(e);
  e.base = text;
  e.askedFor = "";
}

/** Il testo mostrato diventa la base. Le scelte già accettate restano come
 *  firma di colore, così una correzione a mano non cancella la traccia. */
function absorb(e) {
  const sig = render(e).segs.filter(s => s.src).map(s => s.t.trim()).filter(Boolean);
  e.sig = [...new Set([...(e.sig || []), ...sig])];
  e.edits = [];
}

/** Correzione a mano: vale anche su paragrafo consegnato o approvato. */
export function setText(id, text) {
  const e = entry(id);
  if (String(text || "") === render(e).text) return view(id);
  pushHistory(e, "correzione a mano");
  absorb(e);
  e.base = String(text || "");
  e.manual = true;
  e.askedFor = "";
  persist();
  return view(id);
}

/* ------------------------------------------------------ domande e proposte */

export function addNote(id, note) {
  const e = entry(id);
  e.notes = e.notes || [];
  const n = {
    id: `n-${Date.now().toString(36)}`,
    at: new Date().toISOString(),
    where: note.where === "source" ? "source" : "translation",
    selection: String(note.selection || "").slice(0, 400),
    question: String(note.question || "").slice(0, 400),
    answer: String(note.answer || ""),
    from: String(note.from || ""),
    to: String(note.to || ""),
    why: String(note.why || ""),
    st: note.from ? "pend" : "info"
  };
  e.notes.push(n);
  persist();
  return { note: n, paragraph: view(id) };
}

/** Applica la proposta di una nota: cambia il testo solo su clic. */
export function applyNote(id, noteId) {
  const e = entry(id);
  const n = (e.notes || []).find(x => x.id === noteId);
  if (!n) throw httpError(404, "Nota non trovata.");
  if (n.st !== "pend") throw httpError(409, "Nota già decisa.");
  const text = render(e).text;
  const i = text.indexOf(n.from);
  if (i < 0) throw httpError(409, "La parte da cambiare non è più nel testo.");
  pushHistory(e, "nota applicata");
  absorb(e);
  e.base = text.slice(0, i) + n.to + text.slice(i + n.from.length);
  e.sig = [...new Set([...(e.sig || []), n.to.trim()])];
  e.manual = true;
  n.st = "app";
  persist();
  return view(id);
}

export function dismissNote(id, noteId) {
  const e = entry(id);
  const n = (e.notes || []).find(x => x.id === noteId);
  if (!n) throw httpError(404, "Nota non trovata.");
  n.st = "no";
  persist();
  return view(id);
}

/* ------------------------------------------------ memoria del libro */

const cleanRule = s => String(s ?? "").replace(/\s+/g, " ").trim().slice(0, 300);

/** Le regole del libro: valgono per tutti i paragrafi e vanno in ogni prompt. */
export function memory() {
  return {
    rules: (doc.rules || []).map(r => ({ id: r.id, text: r.text, avoid: r.avoid || "" })),
    trash: (doc.rulesTrash || []).map(r => ({ id: r.id, text: r.text, avoid: r.avoid || "", deletedAt: r.deletedAt || null })),
    glossary: doc.glossary || []
  };
}

export function addRule({ text, avoid }) {
  const t = cleanRule(text);
  if (t.length < 3) throw httpError(400, "La regola è troppo corta.");
  doc.rules = doc.rules || [];
  if (doc.rules.length >= 60) throw httpError(400, "Troppe regole: massimo 60.");
  if (doc.rules.some(r => r.text.toLowerCase() === t.toLowerCase())) throw httpError(409, "Questa regola c’è già.");
  doc.rules.push({
    id: `r-${Date.now().toString(36)}`,
    text: t,
    avoid: cleanRule(avoid),
    at: new Date().toISOString()
  });
  persistDoc();
  return { ...memory(), added: doc.rules[doc.rules.length - 1].id };
}

export function updateRule(id, { text, avoid }) {
  const r = (doc.rules || []).find(x => x.id === id);
  if (!r) throw httpError(404, "Regola non trovata.");
  const t = cleanRule(text);
  if (t.length < 3) throw httpError(400, "La regola è troppo corta.");
  r.text = t;
  r.avoid = cleanRule(avoid);
  persistDoc();
  return memory();
}

/** Eliminare una regola non è definitivo: resta in un cesto, si può rimettere. */
export function deleteRule(id) {
  const r = (doc.rules || []).find(x => x.id === id);
  if (!r) throw httpError(404, "Regola non trovata.");
  doc.rules = (doc.rules || []).filter(x => x.id !== id);
  doc.rulesTrash = [...(doc.rulesTrash || []), { ...r, deletedAt: new Date().toISOString() }].slice(-20);
  persistDoc();
  return memory();
}

export function restoreRule(id) {
  const t = (doc.rulesTrash || []).find(x => x.id === id);
  if (!t) throw httpError(404, "Regola eliminata non trovata.");
  if ((doc.rules || []).some(r => r.text.toLowerCase() === t.text.toLowerCase())) {
    throw httpError(409, "Questa regola è già nella memoria.");
  }
  doc.rulesTrash = (doc.rulesTrash || []).filter(x => x.id !== id);
  doc.rules = doc.rules || [];
  doc.rules.push({ id: t.id, text: t.text, avoid: t.avoid || "", at: t.at || new Date().toISOString() });
  persistDoc();
  return memory();
}

/* ------------------------------------------------ chat con l'aiutante */

const CHAT_MAX = 40;

function chatList(id) {
  const e = entry(id);
  if (!Array.isArray(e.chat)) e.chat = [];
  return e.chat;
}

export function chat(id) {
  return chatList(id).map(m => ({
    id: m.id,
    role: m.role === "you" ? "you" : "ai",
    text: m.text,
    edits: m.edits || [],
    rule: m.rule || null,
    before: m.before ?? null,
    was: m.was || null,
    held: !!m.held,
    undone: !!m.undone,
    at: m.at
  }));
}

export function addChatFromTranslator(id, text) {
  const list = chatList(id);
  list.push({
    id: `c-${Date.now().toString(36)}`,
    role: "you",
    text: String(text || "").slice(0, 2000),
    edits: [],
    at: new Date().toISOString()
  });
  entry(id).chat = list.slice(-CHAT_MAX);
  persist();
  return chat(id);
}

/** L'aiutante cambia il testo da solo. Tiene il testo di prima, così il
 *  traduttore può annullare la modifica con un clic. */
export function addChatFromHelper(id, out) {
  const e = entry(id);
  const list = chatList(id);
  compact(e);
  const before = render(e).text;
  const applied = [];
  let next = before;

  for (const raw of (Array.isArray(out.edits) ? out.edits : []).slice(0, 6)) {
    const from = clean(italianQuotes(raw.from));
    if (!from) continue;
    const hit = resolveFrom(next, from);
    if (!hit) continue;
    let to = clean(italianQuotes(raw.to));
    if (hit.stripped) to = stripOuter(to);
    if (!to || hit.text === to) continue;
    if ((doc.glossary || []).some(g => to.toLowerCase().includes(g.src.toLowerCase()))) continue;
    const i = next.indexOf(hit.text);
    next = next.slice(0, i) + to + next.slice(i + hit.text.length);
    applied.push({ from: hit.text, to, why: cleanRule(raw.why) });
  }

  const rule = out.rule && cleanRule(out.rule.text).length >= 3
    ? { text: cleanRule(out.rule.text), avoid: cleanRule(out.rule.avoid) }
    : null;
  /* Paragrafo approvato: la chat non tocca il testo. Le modifiche diventano
   * proposte aperte, così l'approvazione resta del traduttore. */
  const held = e.approved && applied.length > 0;
  const was = applied.length && !held ? { approved: e.approved, handed: e.handed } : null;

  list.push({
    id: `c-${Date.now().toString(36)}-a`,
    role: "ai",
    text: italianQuotes(String(out.answer || "").trim()) || "Il modello non ha risposto.",
    edits: applied,
    rule,
    before: applied.length && !held ? before : null,
    was,
    held,
    undone: false,
    at: new Date().toISOString()
  });
  e.chat = list.slice(-CHAT_MAX);

  if (held) {
    pushHistory(e, "proposte dalla chat", "aiutante");
    applied.forEach((x, i) => e.edits.push({
      id: `ai-${Date.now().toString(36)}-c${i}`,
      h: "ai",
      kind: "idiomatico",
      from: x.from,
      to: x.to,
      why: x.why,
      warn: guardEdit(e.base, x.from, x.to),
      st: "pend"
    }));
  } else if (applied.length) {
    pushHistory(e, "modifica dalla chat", "aiutante");
    absorb(e);
    e.base = next;
    e.manual = true;
    e.askedFor = "";
  }
  persist();
  return chat(id);
}

export function undoChat(id, msgId) {
  const e = entry(id);
  const list = chatList(id);
  const i = list.findIndex(m => m.id === msgId);
  if (i < 0) throw httpError(404, "Messaggio non trovato.");
  const m = list[i];
  if (!m.before) throw httpError(409, "Questo messaggio non ha cambiato il testo.");
  if (m.undone) throw httpError(409, "Modifica già annullata.");
  if (list.slice(i + 1).some(x => x.before && !x.undone)) throw httpError(409, "Annulla prima l’ultima modifica.");
  pushHistory(e, "annulla la chat");
  absorb(e);
  e.base = m.before;
  e.manual = true;
  e.askedFor = "";
  if (m.was) { e.approved = !!m.was.approved; e.handed = !!m.was.handed; }
  m.undone = true;
  persist();
  return chat(id);
}

export function handoff(id) {
  const e = entry(id);
  const v = view(id);
  if (!v.text.trim()) throw httpError(409, "Nessun testo da consegnare.");
  if (v.open > 0) throw httpError(409, "Chiudi le decisioni aperte prima della consegna.");
  pushHistory(e, "consegna all’editor");
  e.handed = true;
  persist();
  return view(id);
}

export function approve(id) {
  const e = entry(id);
  if (!e.handed) throw httpError(409, "Prima consegna il paragrafo all’editor.");
  if (!render(e).text.trim()) throw httpError(409, "Nessun testo da approvare.");
  pushHistory(e, "approvazione");
  e.approved = true;
  persist();
  return view(id);
}

/** Riapre il paragrafo. Vale anche dopo l'approvazione: il traduttore può
 *  sempre tornare indietro. Torna al lavoro, poi si consegna e si approva di nuovo. */
export function reopen(id) {
  const e = entry(id);
  pushHistory(e, e.approved ? "riapertura dopo l’approvazione" : "riapertura delle decisioni");
  e.approved = false;
  e.handed = false;
  persist();
  return view(id);
}

export function reset(id) {
  const e = entry(id);
  pushHistory(e, "ricomincia");
  e.base = "";
  e.edits = [];
  e.handed = false;
  e.approved = false;
  e.manual = false;
  e.askedFor = "";
  e.sig = [];
  persist();
  return view(id);
}

export function demoFor(id) {
  return byId.get(Number(id))?.demo || null;
}

export function projectInfo() {
  return doc;
}

/* ------------------------------------------------------------ documento */

export function documentInfo() {
  return {
    document: {
      name: doc.name || doc.title || "",
      title: doc.title || "",
      from: doc.from,
      to: doc.to,
      imported: fs.existsSync(DOC),
      blocks: doc.blocks.map(b => ({
        id: b.id,
        kind: b.kind,
        level: b.level || null,
        text: b.kind === "heading" ? b.text : b.source,
        words: b.kind === "text" && b.source ? b.source.trim().split(/\s+/).length : 0
      })),
      candidates: candidatesOf(doc.blocks)
    },
    tree: chapters.map(rollup),
    totals: progress()
  };
}

/* ------------------------------------------------------ copie di sicurezza */

/** Copia documento e stato prima di sostituirli. Tiene le ultime 15 copie. */
function backupCurrent(why) {
  try {
    fs.mkdirSync(BACKUPS, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    const file = path.join(BACKUPS, `${stamp}-${why}.json`);
    const done = progress().approved;
    fs.writeFileSync(file, JSON.stringify({
      when: new Date().toISOString(),
      why,
      approved: done,
      document: doc,
      state
    }, null, 2));
    pruneBackups();
    return path.relative(ROOT, file);
  } catch (err) {
    console.error("Copia di sicurezza non riuscita:", err.message);
    return null;
  }
}

function pruneBackups(keep = 15) {
  try {
    const files = fs.readdirSync(BACKUPS).filter(f => f.endsWith(".json")).sort();
    for (const f of files.slice(0, Math.max(0, files.length - keep))) {
      fs.unlinkSync(path.join(BACKUPS, f));
    }
  } catch {}
}

function guardApproved() {
  const done = progress().approved;
  if (!done) return 0;
  const err = httpError(409, `Ci sono ${done} ${done === 1 ? "paragrafo approvato" : "paragrafi approvati"}. Se sostituisci il documento, quel lavoro esce dalla vista.`);
  err.code = "approved";
  throw err;
}

function replaceDocument({ name, blocks, why, force }) {
  if (blocks.length > 3000) throw httpError(400, "Il testo è troppo lungo: massimo 3000 blocchi.");
  if (!force) guardApproved();
  const backup = backupCurrent(why);
  doc = {
    title: String(name || "Documento importato").slice(0, 120),
    name: String(name || "").slice(0, 120),
    from: doc.from || "EN",
    to: doc.to || "IT",
    author: doc.author || "",
    glossary: doc.glossary || [],
    // Libro nuovo, memoria nuova: le regole del libro vecchio non valgono più.
    // Restano nella copia di sicurezza, insieme al documento vecchio.
    rules: [],
    blocks
  };
  state = { paragraphs: {} };
  reindex();
  persistDoc();
  persist();
  return { ...documentInfo(), backup };
}

export function importDocument({ name, text, force = false }) {
  const blocks = splitText(text);
  if (!blocks.length) throw httpError(400, "Il testo è vuoto.");
  return replaceDocument({ name, blocks, why: "import", force });
}

/** Importa un .docx. I titoli veri di Word diventano titoli; gli altri blocchi
 *  restano testo e l'analisi IA cerca i titoli non formattati. */
export function importDocx({ name, buffer, force = false }) {
  const paras = docxParagraphs(buffer);
  let id = 1;
  const blocks = paras.map(p => (p.level
    ? { id: id++, kind: "heading", level: p.level, text: p.text }
    : { id: id++, kind: "text", source: p.text }));
  return replaceDocument({ name, blocks, why: "docx", force });
}

export function applyHeadings(headings) {
  const found = new Map((headings || []).map(h => [Number(h.id), Number(h.level)]));
  for (const b of doc.blocks) {
    if (b.kind !== "text" || b.demo) continue;
    const level = found.get(b.id);
    if (!level) continue;
    b.kind = "heading";
    b.level = Math.min(3, Math.max(1, level));
    b.text = b.source;
    delete b.source;
  }
  reindex();
  persistDoc();
  return documentInfo();
}

export function setBlock({ id, kind, level }) {
  const b = doc.blocks.find(x => x.id === Number(id));
  if (!b) throw httpError(404, "Blocco non trovato.");
  if (b.demo) throw httpError(409, "Blocco del testo di esempio: non si cambia.");
  if (kind === "skip") {
    b.kind = "skip";
  } else if (kind === "text") {
    b.kind = "text";
    b.source = b.text;
    delete b.text;
    delete b.level;
  } else {
    b.kind = "heading";
    b.level = Math.min(3, Math.max(1, Number(level) || 1));
    b.text = b.source || b.text;
    delete b.source;
  }
  reindex();
  persistDoc();
  return documentInfo();
}

export function loadSample({ force = false } = {}) {
  if (!force) guardApproved();
  const backup = backupCurrent("esempio");
  try { fs.unlinkSync(DOC); } catch {}
  doc = readDoc();
  state = { paragraphs: {} };
  reindex();
  persist();
  return { ...documentInfo(), backup };
}
