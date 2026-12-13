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
let units = new Map();
let unitOrder = [];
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

  units = new Map();
  unitOrder = [];
  for (const c of chapters) registerUnit(c, null, 0);
}

/* Unità di lavoro: un capitolo o un sottocapitolo. I paragrafi di un capitolo
 *  sono i suoi più quelli dei sottocapitoli; un sottocapitolo ha solo i suoi. */
function registerUnit(node, parentId, depth) {
  const unit = {
    id: Number(node.id),
    title: node.title,
    level: node.level || 1,
    depth,
    parentId,
    paragraphs: [...(node.paragraphs || [])],
    subs: (node.subs || []).map(s => Number(s.id))
  };
  units.set(unit.id, unit);
  unitOrder.push(unit.id);
  for (const s of node.subs || []) {
    const child = registerUnit(s, unit.id, depth + 1);
    for (const p of child.paragraphs) unit.paragraphs.push(p);
  }
  return unit;
}

function unitOf(nodeId) {
  const u = units.get(Number(nodeId));
  if (!u) throw httpError(404, "Capitolo non trovato.");
  return u;
}

function unitIds(nodeId) {
  return unitOf(nodeId).paragraphs.map(p => p.id);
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
      if (!raw.chapters || typeof raw.chapters !== "object") raw.chapters = {};
      for (const rec of Object.values(raw.chapters)) {
        if (!rec || typeof rec !== "object") continue;
        if (typeof rec.titleIt !== "string") rec.titleIt = "";
        if (!Array.isArray(rec.chat)) rec.chat = [];
        if (!Array.isArray(rec.history)) rec.history = [];
        if (!Array.isArray(rec.future)) rec.future = [];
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
    /* Una proposta non si colora sopra un testo già accettato: lì non si può
     *  applicare, e il grigio resterebbe per sempre senza diventare verde. */
    const free = i => i >= 0 && [...Array(ed.from.length)].every((_, k) => !eid[i + k]);
    let i = text.indexOf(ed.from);
    while (i >= 0 && !free(i)) i = text.indexOf(ed.from, i + 1);
    if (i < 0) { ed.st = "sup"; continue; }
    live.push(ed);
    for (let k = i; k < i + ed.from.length; k++) {
      const hit = pend[k];
      pend[k] = { ids: [...new Set([...(hit ? hit.ids : []), ed.id])] };
    }
  }

  /* Le proposte rifiutate restano visibili in rosso: il traduttore vede cosa
   *  ha scartato e può rimetterle in attesa. */
  const rej = new Array(text.length).fill(null);
  for (const ed of e.edits.filter(x => x.st === "rej")) {
    const i = text.indexOf(ed.from);
    if (i < 0) continue;
    for (let k = i; k < i + ed.from.length; k++) {
      if (pend[k]) continue;
      const hit = rej[k];
      rej[k] = { ids: [...new Set([...(hit ? hit.ids : []), ed.id])] };
    }
  }

  const segs = [];
  let i = 0;
  while (i < text.length) {
    let j = i + 1;
    const same = (a, b) => (a ? a.ids.join() : "") === (b ? b.ids.join() : "");
    while (j < text.length && src[j] === src[i] && same(pend[j], pend[i]) && same(rej[j], rej[i]) && eid[j] === eid[i]) j++;
    const seg = { t: text.slice(i, j) };
    if (src[i]) seg.src = src[i];
    if (eid[i]) { seg.editId = eid[i]; seg.st = "acc"; }
    if (pend[i]) { seg.pend = true; seg.ids = pend[i].ids; seg.st = "pend"; }
    else if (rej[i]) { seg.rids = rej[i].ids; seg.st = "rej"; }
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
    source: p ? p.source || "" : "",
    open,
    manual: e.manual,
    where: where.get(Number(id)) || null,
    edits: e.edits.map(x => ({ id: x.id, h: x.h, kind: x.kind, from: x.from, to: x.to, why: x.why, warn: x.warn || null, st: x.st })),
    openEdits: live.map(x => ({ id: x.id, h: x.h, kind: x.kind, from: x.from, to: x.to, why: x.why, warn: x.warn || null })),
    handed: e.handed,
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
    handed: v.handed,
    open: v.open,
    hasText: !!v.text.trim(),
    words: v.words
  };
}

/* Stato del capitolo, calcolato dai paragrafi. Una sola verità. */
function statusFromItems(items) {
  if (!items.length) return "empty";
  const texted = items.filter(i => i.hasText);
  if (!texted.length) return "empty";
  if (texted.length < items.length) return "parziale";
  if (items.every(i => i.approved)) return "approved";
  if (items.every(i => i.handed)) return "handed";
  if (items.some(i => i.open > 0)) return "revisione";
  return "pronto";
}

function statusOfViews(views) {
  return statusFromItems(views.map(v => ({
    approved: v.approved,
    handed: v.handed,
    open: v.open,
    hasText: !!String(v.text || "").trim()
  })));
}

function rollup(node) {
  const subs = (node.subs || []).map(rollup);
  const leaves = (node.paragraphs || []).map(leafOf);
  const items = [...leaves, ...subs.flatMap(s => s.items)];
  const approved = items.filter(i => i.approved).length;
  const total = items.length;
  const words = items.reduce((n, i) => n + i.words, 0);
  const rec = (state.chapters || {})[String(node.id)] || {};
  const status = statusFromItems(items);
  return {
    id: node.id,
    title: node.title,
    titleIt: rec.titleIt || "",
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
    chaptersProgress: chaptersProgress(),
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

export function chaptersProgress() {
  const list = chapters.map(c => statusOfViews(unitIds(c.id).map(id => view(id))));
  return {
    total: list.length,
    approved: list.filter(s => s === "approved").length,
    handed: list.filter(s => s === "handed").length,
    working: list.filter(s => s === "revisione" || s === "pronto" || s === "parziale").length,
    empty: list.filter(s => s === "empty").length
  };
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

/** Il modello a volte mette le virgolette attorno alla stringa, o usa apostrofi
 *  e virgolette diversi. Cerco la stringa nel testo e torno quella vera. */
const samePunct = s => String(s).replace(/[’‘]/g, "'").replace(/[“”]/g, '"');

function resolveFrom(base, from) {
  for (const c of [from, stripOuter(from)]) {
    if (c && base.includes(c)) return { text: c, stripped: c !== from };
  }
  for (const c of [from, stripOuter(from)]) {
    if (!c) continue;
    const i = samePunct(base).indexOf(samePunct(c));
    if (i >= 0) return { text: base.slice(i, i + c.length), stripped: true };
  }
  return null;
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

/** Correzione a mano: vale anche su paragrafo consegnato o approvato.
 *  Se il paragrafo era approvato, l'approvazione torna indietro: il testo è
 *  cambiato, l'✓ lo dà di nuovo il traduttore. */
export function setText(id, text) {
  const e = entry(id);
  if (String(text || "") === render(e).text) return view(id);
  pushHistory(e, "correzione a mano");
  absorb(e);
  e.base = String(text || "");
  if (e.approved) e.approved = false;
  e.manual = true;
  e.askedFor = "";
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
  state = { paragraphs: {}, chapters: {} };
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
  /* Il blocco fuori dal testo tiene il suo testo in `source`. Nel tornare
   *  dentro il testo il testo non si perde: si riusa quello che c'è. */
  if (!b.source && b.text) b.source = b.text;
  if (kind === "skip") {
    b.kind = "skip";
    delete b.text;
    delete b.level;
  } else if (kind === "text") {
    b.kind = "text";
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
  state = { paragraphs: {}, chapters: {} };
  reindex();
  persist();
  return { ...documentInfo(), backup };
}

/* ============================================================== capitoli */

/* Il lavoro è grande: si salva su disco da solo, poco dopo ogni azione, senza
 *  scrivere dieci volte di seguito mentre si clicca. */
let saveTimer = 0;

function saveSoon() {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = 0;
    try { persist(); } catch (err) { console.error("Salvataggio non riuscito:", err.message); }
  }, 300);
}

function saveNow() {
  if (!saveTimer) return;
  clearTimeout(saveTimer);
  saveTimer = 0;
  try { persist(); } catch (err) { console.error("Salvataggio non riuscito:", err.message); }
}

process.on("exit", saveNow);
for (const sig of ["SIGINT", "SIGTERM"]) {
  process.once(sig, () => { saveNow(); process.exit(0); });
}

const CH_HIST_MAX = 20;

function chapterRec(nodeId) {
  unitOf(nodeId);
  state.chapters = state.chapters || {};
  const key = String(Number(nodeId));
  if (!state.chapters[key]) state.chapters[key] = { titleIt: "", chat: [], history: [], future: [] };
  const rec = state.chapters[key];
  if (typeof rec.titleIt !== "string") rec.titleIt = "";
  if (!Array.isArray(rec.chat)) rec.chat = [];
  if (!Array.isArray(rec.history)) rec.history = [];
  if (!Array.isArray(rec.future)) rec.future = [];
  return rec;
}

function chapterSnap(ids) {
  const out = {};
  for (const id of ids) out[id] = snapOf(entry(id));
  return out;
}

function restoreChapter(ids, snap) {
  for (const id of ids) if (snap[id]) restoreSnap(entry(id), snap[id]);
}

function pushChapterHistory(nodeId, what, who = "tu") {
  const rec = chapterRec(nodeId);
  rec.history.push({ at: new Date().toISOString(), who, what, snap: chapterSnap(unitIds(nodeId)) });
  if (rec.history.length > CH_HIST_MAX) rec.history.shift();
  rec.future = [];
}

export function chapterView(nodeId) {
  const u = unitOf(nodeId);
  const ids = u.paragraphs.map(p => p.id);
  const views = ids.map(id => view(id));
  const rec = chapterRec(u.id);
  const open = views.reduce((n, v) => n + v.open, 0);
  const words = views.reduce((n, v) => n + v.words, 0);
  return {
    id: u.id,
    title: u.title,
    titleIt: rec.titleIt || "",
    level: u.level,
    depth: u.depth,
    parentId: u.parentId,
    status: statusOfViews(views),
    ids,
    paragraphs: views,
    open,
    words,
    counts: {
      paragraphs: views.length,
      translated: views.filter(v => String(v.text || "").trim()).length,
      approved: views.filter(v => v.approved).length,
      handed: views.filter(v => v.handed).length
    },
    chat: chapterChat(u.id),
    history: rec.history.map(h => ({ at: h.at, who: h.who, what: h.what })),
    canUndo: rec.history.length > 0,
    canRedo: rec.future.length > 0
  };
}

export function chaptersSummary() {
  return {
    chapters: chapters.map(c => {
      const v = chapterView(c.id);
      return {
        id: v.id,
        title: v.title,
        titleIt: v.titleIt,
        status: v.status,
        counts: v.counts,
        open: v.open,
        words: v.words
      };
    }),
    progress: chaptersProgress()
  };
}

/** L'editor delle bozze: capitoli in ordine di lettura. Il testo arriva solo
 *  per i capitoli che sono nelle bozze o approvati. */
export function drafts() {
  return {
    title: doc.title,
    chapters: chapters.map(c => {
      const v = chapterView(c.id);
      const keep = v.status === "handed" || v.status === "approved";
      return {
        id: v.id,
        title: v.title,
        titleIt: v.titleIt,
        status: v.status,
        counts: v.counts,
        words: v.words,
        paragraphs: keep ? v.paragraphs : []
      };
    }),
    progress: chaptersProgress()
  };
}

const MAX_PROPOSALS = 10;
const MAX_PROPOSALS_PER_PARAGRAPH = 3;

/** Il risultato di una traduzione di capitolo entra nei paragrafi: testo dove
 *  manca, proposte per il resto. Il testo già presente non si sovrascrive. */
export function chapterTranslate(nodeId, out, only = null) {
  const u = unitOf(nodeId);
  const ids = u.paragraphs.map(p => p.id);
  const allowed = only ? new Set(only.map(Number)) : new Set(ids);
  if (ids.some(id => entry(id).handed)) {
    throw httpError(409, "Il capitolo è già nelle bozze. Riapri la revisione per tradurlo di nuovo.");
  }
  pushChapterHistory(u.id, "traduzione del capitolo", "aiutante");

  const got = new Map((Array.isArray(out.paragrafi) ? out.paragrafi : []).map(p => [Number(p.id), p]));
  const missing = [];
  const touched = new Set();
  for (const p of u.paragraphs) {
    if (!allowed.has(p.id)) continue;
    const e = entry(p.id);
    compact(e);
    const res = got.get(p.id);
    const fresh = res ? italianQuotes(String(res.testo || "").trim()) : "";
    if (!e.base.trim()) {
      if (!fresh) { missing.push(p.id); continue; }
      if (out.provider !== "demo") {
        const bad = firstVersionProblem(p.source || "", fresh);
        if (bad) { missing.push(p.id); continue; }
      }
      e.base = fresh;
      e.manual = false;
    }
    e.edits = e.edits.filter(x => x.st !== "pend");
    e.askedFor = e.base;
    touched.add(p.id);
  }

  const perParagraph = new Map();
  let total = 0;
  const list = Array.isArray(out.proposte) ? out.proposte : [];
  for (const raw of list) {
    if (!raw || total >= MAX_PROPOSALS) continue;
    const pid = Number(raw.pid ?? raw.id);
    if (!touched.has(pid)) continue;
    const count = perParagraph.get(pid) || 0;
    if (count >= MAX_PROPOSALS_PER_PARAGRAPH) continue;
    const e = entry(pid);
    const from = clean(italianQuotes(raw.from));
    if (!from) continue;
    const hit = resolveFrom(e.base, from);
    if (!hit) continue;
    let to = clean(italianQuotes(raw.to));
    if (hit.stripped) to = stripOuter(to);
    if (!to || hit.text === to) continue;
    if ((doc.glossary || []).some(g => to.toLowerCase().includes(g.src.toLowerCase()))) continue;
    e.edits.push({
      id: `ai-${Date.now().toString(36)}-${total}`,
      h: "ai",
      kind: KINDS.includes(raw.kind) ? raw.kind : "idiomatico",
      from: hit.text,
      to,
      why: String(italianQuotes(raw.why) || "").slice(0, 240),
      warn: guardEdit(e.base, hit.text, to),
      st: "pend"
    });
    perParagraph.set(pid, count + 1);
    total++;
  }

  const rec = chapterRec(u.id);
  const title = italianQuotes(String(out.titolo || "").trim()).slice(0, 200);
  if (title) rec.titleIt = title;

  saveSoon();
  return { ...chapterView(u.id), missing };
}

export function rejectAllInChapter(nodeId) {
  const ids = unitIds(nodeId);
  const open = ids.flatMap(id => entry(id).edits.filter(x => x.st === "pend"));
  if (!open.length) throw httpError(409, "Nessuna proposta aperta.");
  pushChapterHistory(nodeId, "rifiuta tutte le proposte");
  for (const ed of open) ed.st = "rej";
  saveSoon();
  return { ...chapterView(nodeId), rejected: open.length };
}

export function chapterHandoff(nodeId) {
  const v = chapterView(nodeId);
  const empty = v.paragraphs.filter(p => !String(p.text || "").trim());
  if (empty.length) {
    throw httpError(409, `Mancano ${empty.length} paragrafi: ${empty.map(p => p.id).join(", ")}.`);
  }
  if (v.open > 0) {
    throw httpError(409, `Restano ${v.open} ${v.open === 1 ? "proposta aperta" : "proposte aperte"}. Decidile, oppure «Rifiuta tutte».`);
  }
  pushChapterHistory(nodeId, "chiusura della revisione");
  for (const id of v.ids) entry(id).handed = true;
  saveSoon();
  return chapterView(nodeId);
}

export function chapterApprove(nodeId) {
  const v = chapterView(nodeId);
  if (v.status !== "handed") {
    throw httpError(409, "Il capitolo deve essere nelle bozze prima dell’approvazione.");
  }
  pushChapterHistory(nodeId, "approvazione del capitolo");
  for (const id of v.ids) entry(id).approved = true;
  saveSoon();
  return chapterView(nodeId);
}

export function chapterReopen(nodeId) {
  const v = chapterView(nodeId);
  if (v.status !== "handed" && v.status !== "approved") {
    throw httpError(409, "Questo capitolo non è nelle bozze.");
  }
  pushChapterHistory(nodeId, "riapertura della revisione");
  for (const id of v.ids) {
    const e = entry(id);
    e.approved = false;
    e.handed = false;
  }
  saveSoon();
  return chapterView(nodeId);
}

export function chapterUndo(nodeId) {
  const rec = chapterRec(nodeId);
  if (!rec.history.length) throw httpError(409, "Niente da annullare.");
  const ids = unitIds(nodeId);
  const last = rec.history.pop();
  rec.future.push({ at: new Date().toISOString(), who: "tu", what: last.what, snap: chapterSnap(ids) });
  if (rec.future.length > CH_HIST_MAX) rec.future.shift();
  restoreChapter(ids, last.snap);
  saveSoon();
  return chapterView(nodeId);
}

export function chapterRedo(nodeId) {
  const rec = chapterRec(nodeId);
  if (!rec.future.length) throw httpError(409, "Niente da ripetere.");
  const ids = unitIds(nodeId);
  const next = rec.future.pop();
  rec.history.push({ at: new Date().toISOString(), who: "tu", what: next.what, snap: chapterSnap(ids) });
  if (rec.history.length > CH_HIST_MAX) rec.history.shift();
  restoreChapter(ids, next.snap);
  saveSoon();
  return chapterView(nodeId);
}

export function setChapterTitle(nodeId, title) {
  unitOf(nodeId);
  const t = String(title || "").replace(/\s+/g, " ").trim().slice(0, 200);
  const rec = chapterRec(nodeId);
  if (t === rec.titleIt) return chapterView(nodeId);
  pushChapterHistory(nodeId, "correzione del titolo");
  rec.titleIt = t;
  saveSoon();
  return chapterView(nodeId);
}

/* ------------------------------------------------------ chat del capitolo */

const CHAT_MAX = 40;

function chapterChatList(nodeId) {
  return chapterRec(nodeId).chat;
}

export function chapterChat(nodeId) {
  return chapterChatList(nodeId).map(m => ({
    id: m.id,
    role: m.role === "you" ? "you" : "ai",
    text: m.text,
    edits: m.edits || [],
    rule: m.rule || null,
    before: m.before || null,
    undone: !!m.undone,
    at: m.at
  }));
}

export function addChapterChatFromTranslator(nodeId, text) {
  const rec = chapterRec(nodeId);
  rec.chat.push({
    id: `c-${Date.now().toString(36)}`,
    role: "you",
    text: String(text || "").slice(0, 2000),
    edits: [],
    at: new Date().toISOString()
  });
  rec.chat = rec.chat.slice(-CHAT_MAX);
  saveSoon();
  return chapterChat(nodeId);
}

/** La chat cambia il testo del capitolo. Il traduttore può annullare con un clic.
 *  Un capitolo approvato torna «Nelle bozze»: l'approvazione la dà di nuovo lui. */
export function addChapterChatFromHelper(nodeId, out) {
  const u = unitOf(nodeId);
  const rec = chapterRec(u.id);
  if ((out.edits || []).length) pushChapterHistory(u.id, "modifica dalla chat", "aiutante");

  const texts = {};
  const approvedBefore = {};
  const applied = [];
  for (const raw of (Array.isArray(out.edits) ? out.edits : []).slice(0, 3)) {
    const pid = Number(raw.pid ?? raw.id);
    if (!u.paragraphs.some(p => p.id === pid)) continue;
    const e = entry(pid);
    compact(e);
    const text = render(e).text;
    const from = clean(italianQuotes(raw.from));
    if (!from) continue;
    const hit = resolveFrom(text, from);
    if (!hit) continue;
    let to = clean(italianQuotes(raw.to));
    if (hit.stripped) to = stripOuter(to);
    if (!to || hit.text === to) continue;
    if (!(pid in texts)) {
      texts[pid] = text;
      approvedBefore[pid] = !!e.approved;
    }
    const i = text.indexOf(hit.text);
    absorb(e);
    e.base = text.slice(0, i) + to + text.slice(i + hit.text.length);
    e.manual = true;
    e.askedFor = "";
    if (e.approved) e.approved = false;
    applied.push({ pid, from: hit.text, to, why: cleanRule(raw.why) });
  }

  const rule = out.rule && cleanRule(out.rule.text).length >= 3
    ? { text: cleanRule(out.rule.text), avoid: cleanRule(out.rule.avoid) }
    : null;

  rec.chat.push({
    id: `c-${Date.now().toString(36)}-a`,
    role: "ai",
    text: italianQuotes(String(out.answer || "").trim()) || "Il modello non ha risposto.",
    edits: applied,
    rule,
    before: applied.length ? { texts, approved: approvedBefore } : null,
    undone: false,
    at: new Date().toISOString()
  });
  rec.chat = rec.chat.slice(-CHAT_MAX);
  saveSoon();
  return chapterView(u.id);
}

export function undoChapterChat(nodeId, msgId) {
  const u = unitOf(nodeId);
  const rec = chapterRec(u.id);
  const i = rec.chat.findIndex(m => m.id === msgId);
  if (i < 0) throw httpError(404, "Messaggio non trovato.");
  const m = rec.chat[i];
  if (!m.before) throw httpError(409, "Questo messaggio non ha cambiato il testo.");
  if (m.undone) throw httpError(409, "Modifica già annullata.");
  if (rec.chat.slice(i + 1).some(x => x.before && !x.undone)) {
    throw httpError(409, "Annulla prima l’ultima modifica.");
  }
  pushChapterHistory(u.id, "annulla la chat");
  for (const [pid, text] of Object.entries(m.before.texts || {})) {
    const e = entry(pid);
    absorb(e);
    e.base = text;
    e.manual = true;
    e.askedFor = "";
    if (m.before.approved && pid in m.before.approved) e.approved = !!m.before.approved[pid];
  }
  m.undone = true;
  saveSoon();
  return chapterView(u.id);
}
