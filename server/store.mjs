import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");
const DATA = path.join(ROOT, "data");
const STATE = path.join(DATA, "state.json");

export const HELPERS = {
  voce: { name: "Voce dell’autore", short: "Voce", color: "#7A4E7E", cls: "v", sign: "V" },
  scritt: { name: "Scrittore", short: "Scrittore", color: "#B4553A", cls: "s", sign: "S" },
  term: { name: "Terminologo", short: "Terminologo", color: "#2F7F72", cls: "t", sign: "T" },
  lett: { name: "Lettore", short: "Lettore", color: "#5B6ABF", cls: "l", sign: "L" }
};

const project = JSON.parse(fs.readFileSync(path.join(DATA, "project.json"), "utf8"));
const byId = new Map(project.paragraphs.map(p => [p.id, p]));

let state = load();

function load() {
  try {
    const raw = JSON.parse(fs.readFileSync(STATE, "utf8"));
    if (raw && raw.paragraphs) return raw;
  } catch {}
  return { paragraphs: {} };
}

function persist() {
  fs.mkdirSync(DATA, { recursive: true });
  const tmp = STATE + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(state, null, 2));
  fs.renameSync(tmp, STATE);
}

function blank(id) {
  return { id, base: "", edits: [], writer: null, handed: false, approved: false, manual: false };
}

export function entry(id) {
  const p = byId.get(Number(id));
  if (!p) throw httpError(404, "Paragrafo non trovato.");
  if (!state.paragraphs[id]) state.paragraphs[id] = blank(p.id);
  return state.paragraphs[id];
}

function httpError(status, message) {
  const e = new Error(message);
  e.status = status;
  return e;
}
export { httpError };

/* ------------------------------------------------------------ calcolo */

const samePend = (a, b) => {
  if (!a && !b) return true;
  if (!a || !b) return false;
  return a.hs.join() === b.hs.join() && a.ids.join() === b.ids.join();
};

/**
 * Testo corrente = base piu le modifiche accettate.
 * Sopra il testo segna le proposte aperte: due aiutanti sulla stessa parola
 * danno un solo tratto con due icone.
 */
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
  for (const p of parts) for (let i = 0; i < p.t.length; i++) src.push(p.src || null);

  const pend = new Array(text.length).fill(null);
  const live = [];
  for (const ed of e.edits.filter(x => x.st === "pend")) {
    const i = text.indexOf(ed.from);
    if (i < 0) { ed.st = "sup"; continue; }
    live.push(ed);
    for (let k = i; k < i + ed.from.length; k++) {
      const hit = pend[k];
      pend[k] = {
        hs: [...new Set([...(hit ? hit.hs : []), ed.h])],
        ids: [...new Set([...(hit ? hit.ids : []), ed.id])]
      };
    }
  }

  const segs = [];
  let i = 0;
  while (i < text.length) {
    let j = i + 1;
    while (j < text.length && src[j] === src[i] && samePend(pend[j], pend[i])) j++;
    const seg = { t: text.slice(i, j) };
    if (src[i]) seg.src = src[i];
    if (pend[i]) { seg.pend = true; seg.hs = pend[i].hs; seg.ids = pend[i].ids; }
    segs.push(seg);
    i = j;
  }

  return { text, segs, live };
}

/* ------------------------------------------------------------ vista */

export function view(id, checksFor) {
  const e = entry(id);
  const { text, segs, live } = render(e);
  const pending = e.edits.filter(x => x.st === "pend");
  const shared = segs.filter(s => s.pend && s.hs.length > 1).length;
  const open = pending.length + (e.writer && e.writer.st === "pend" ? 1 : 0);
  const status = e.approved ? "approved" : e.handed ? "handed" : open ? "draft" : text ? "ready" : "empty";
  return {
    id: e.id,
    status,
    text,
    segs,
    open,
    shared,
    manual: e.manual,
    writer: e.writer,
    edits: e.edits.map(x => ({ id: x.id, h: x.h, from: x.from, to: x.to, why: x.why, st: x.st })),
    openEdits: live.map(x => ({ id: x.id, h: x.h, from: x.from, to: x.to, why: x.why })),
    handed: e.handed,
    approved: e.approved,
    checks: checksFor ? checksFor(e, byId.get(Number(id)), text, open, project.glossary) : [],
    words: text.trim() ? text.trim().split(/\s+/).length : 0
  };
}

export function summary() {
  return {
    title: project.title,
    from: project.from,
    to: project.to,
    author: project.author,
    glossary: project.glossary,
    helpers: HELPERS,
    paragraphs: project.paragraphs.map(p => {
      const v = view(p.id);
      return {
        id: p.id,
        source: p.source,
        draft: v.text,
        handed: v.handed,
        approved: v.approved,
        status: v.status,
        open: v.open
      };
    })
  };
}

export function progress() {
  const all = project.paragraphs.map(p => view(p.id));
  return { approved: all.filter(v => v.approved).length, total: all.length };
}

/* ------------------------------------------------------------ azioni */

/** Il modello a volte aggiunge puntini o virgolette alle stringhe. Le togliamo,
 *  e scartiamo la modifica se la stringa non è nel testo. */
function clean(s) {
  let t = String(s ?? "").trim();
  for (let i = 0; i < 3; i++) {
    t = t.replace(/^(?:\.{2,}|…)+\s*/, "").replace(/\s*(?:\.{2,}|…)+$/, "")
      .replace(/^[«»"'“”‘’\s]+/, "").replace(/[«»"'“”‘’\s]+$/, "");
  }
  return t.trim();
}

export function suggestionsMerged(id, props) {
  const e = entry(id);
  if (props.voce) { e.base = props.voce; e.manual = false; }
  e.edits = e.edits.filter(x => x.st !== "pend" || (x.h !== "term" && x.h !== "lett"));
  const add = (list, h) => (Array.isArray(list) ? list : [])
    .map(x => (x ? { from: clean(x.from), to: clean(x.to), why: x.why } : null))
    .filter(x => x && x.from && x.to && x.from !== x.to && e.base.includes(x.from))
    .filter(x => !project.glossary.some(g => x.to.toLowerCase().includes(g.src.toLowerCase())))
    .slice(0, 4)
    .forEach((x, i) => e.edits.push({
      id: `${h}-${Date.now().toString(36)}-${i}`,
      h,
      from: x.from,
      to: x.to,
      why: String(x.why || "").slice(0, 240),
      st: "pend"
    }));
  add(props.term, "term");
  add(props.lett, "lett");
  if (props.scritt && props.scritt.text) {
    e.writer = { text: String(props.scritt.text), why: String(props.scritt.why || "").slice(0, 240), st: "pend" };
  }
  persist();
  return view(id);
}

export function decide(id, editId, action) {
  const e = entry(id);
  const ed = e.edits.find(x => x.id === editId);
  if (!ed) throw httpError(404, "Proposta non trovata.");
  if (e.approved) throw httpError(409, "Paragrafo approvato: la sequenza è chiusa.");
  if (e.handed) throw httpError(409, "Paragrafo consegnato. Riapri le decisioni.");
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
  } else if (action === "reject") {
    ed.st = "rej";
  } else {
    throw httpError(400, "Azione non valida.");
  }
  persist();
  return view(id);
}

export function decideWriter(id, action) {
  const e = entry(id);
  if (!e.writer) throw httpError(404, "Nessuna proposta dello Scrittore.");
  if (e.approved) throw httpError(409, "Paragrafo approvato: la sequenza è chiusa.");
  if (e.handed) throw httpError(409, "Paragrafo consegnato. Riapri le decisioni.");
  if (action === "accept") {
    e.base = e.writer.text;
    e.manual = false;
    e.writer.st = "acc";
    e.edits.forEach(x => { if (x.st === "pend") x.st = "sup"; });
  } else if (action === "reject") {
    e.writer.st = "rej";
  } else {
    throw httpError(400, "Azione non valida.");
  }
  persist();
  return view(id);
}

export function setText(id, text) {
  const e = entry(id);
  if (e.approved) throw httpError(409, "Paragrafo approvato: la sequenza è chiusa.");
  if (e.handed) throw httpError(409, "Paragrafo consegnato. Riapri le decisioni.");
  e.base = String(text || "");
  e.manual = true;
  e.edits = [];
  if (e.writer && e.writer.st === "pend") e.writer.st = "sup";
  persist();
  return view(id);
}

export function handoff(id) {
  const e = entry(id);
  const v = view(id);
  if (!v.text.trim()) throw httpError(409, "Nessun testo da consegnare.");
  if (v.open > 0) throw httpError(409, "Chiudi le decisioni aperte prima della consegna.");
  e.handed = true;
  persist();
  return view(id);
}

export function approve(id) {
  const e = entry(id);
  if (!e.handed) throw httpError(409, "Prima consegna il paragrafo all’editor.");
  if (!render(e).text.trim()) throw httpError(409, "Nessun testo da approvare.");
  e.approved = true;
  persist();
  return view(id);
}

export function reopen(id) {
  const e = entry(id);
  if (e.approved) throw httpError(409, "Paragrafo approvato: la sequenza è chiusa.");
  e.handed = false;
  persist();
  return view(id);
}

export function reset(id) {
  const p = byId.get(Number(id));
  if (!p) throw httpError(404, "Paragrafo non trovato.");
  state.paragraphs[id] = blank(p.id);
  persist();
  return view(id);
}

export function demoFor(id) {
  return byId.get(Number(id))?.demo || null;
}

export function projectInfo() {
  return project;
}
