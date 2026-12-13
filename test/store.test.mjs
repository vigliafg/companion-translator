/**
 * Test del server sul lavoro a capitoli: traduzione, stati calcolati,
 * chiusura della revisione, bozze, approvazione finale, titolo e chat.
 *
 * Il test copia `server/` e `data/` in una cartella temporanea e lavora lì:
 * il libro vero non viene toccato.
 *
 * Si lancia con:  npm test
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "ct-test-"));
for (const dir of ["server", "data"]) {
  fs.cpSync(path.join(ROOT, dir), path.join(TMP, dir), { recursive: true });
}

const store = await import(pathToFileURL(path.join(TMP, "server", "store.mjs")).href);

let pass = 0, fail = 0;
function ok(name, cond, detail = "") {
  if (cond) { pass++; console.log("PASS  " + name); }
  else { fail++; console.log("FAIL  " + name + (detail ? "  · " + detail : "")); }
}
function noThrow(name, fn) {
  try { fn(); return true; } catch (e) { console.log("      errore: " + e.message); return false; }
}

/* Capitolo 106: paragrafi 3, 4, 5, 6. Il demo copre 3, 4, 5. */
const NODE = 106;
const IDS = [3, 4, 5, 6];
const view = id => store.view(id);
const chapter = () => store.chapterView(NODE);

function clean() {
  for (const id of IDS) store.reset(id);
  const rec = store.chapterView(NODE);
  void rec;
}

const demoOut = (proposals = []) => ({
  provider: "demo",
  titolo: "Capitolo VI — Maiale e pepe",
  paragrafi: IDS.map(id => ({ id, testo: `Testo italiano del paragrafo ${id}.` })),
  proposte: proposals
});

clean();

/* ------------------------------------------------------- punto di partenza */
ok("0. il capitolo parte vuoto", chapter().status === "empty", chapter().status);
ok("0. il capitolo ha quattro paragrafi", chapter().ids.join() === IDS.join(), chapter().ids.join());

/* ------------------------------------------------------- traduzione */
let out = store.chapterTranslate(NODE, demoOut([
  { id: 3, from: "Testo italiano del paragrafo 3.", to: "Testo italiano del paragrafo 3, rifatto.", why: "prova" }
]));
ok("1. la traduzione riempie tutti i paragrafi", out.paragraphs.every(p => p.text.trim()));
ok("1. il testo arriva nei paragrafi", view(4).text === "Testo italiano del paragrafo 4.");
ok("1. il titolo viene salvato", out.titleIt === "Capitolo VI — Maiale e pepe", out.titleIt);
ok("1. lo stato è «In revisione»", out.status === "revisione", out.status);
ok("1. la proposta è aperta", out.open === 1, `open=${out.open}`);
ok("1. la parte in attesa è marcata «pend»",
  chapter().paragraphs.find(p => p.id === 3).segs.some(s => s.st === "pend"),
  JSON.stringify(chapter().paragraphs.find(p => p.id === 3).segs.map(s => s.st || "-")));

/* ------------------------------------------------------- blocco della consegna */
let blocked = false;
try { store.chapterHandoff(NODE); } catch (e) { blocked = e.status === 409; }
ok("2. «Chiudi la revisione» si blocca con proposte aperte", blocked);

/* ------------------------------------------------------- decisione e chiusura */
const editId = chapter().paragraphs.find(p => p.id === 3).edits[0].id;
store.decide(3, editId, "accept");
ok("3. accettare cambia il testo", view(3).text.includes("rifatto"));
ok("3. la parte accettata è marcata «acc»", view(3).segs.some(s => s.st === "acc"),
  JSON.stringify(view(3).segs.map(s => s.st || "-")));
ok("3. senza proposte aperte lo stato è «Pronto»", chapter().status === "pronto", chapter().status);

store.chapterHandoff(NODE);
ok("4. «Chiudi la revisione» porta il capitolo nelle bozze", chapter().status === "handed", chapter().status);
ok("4. tutti i paragrafi sono consegnati", chapter().paragraphs.every(p => p.handed));

/* ------------------------------------------------------- bozze e approvazione */
const drafts = store.drafts();
ok("5. le bozze elencano i capitoli in ordine di lettura", drafts.chapters.map(c => c.id).join() === "101,102,106,107", drafts.chapters.map(c => c.id).join());
const inDrafts = drafts.chapters.find(c => c.id === NODE);
ok("5. il capitolo nelle bozze porta il testo", inDrafts.paragraphs.length === 4);
ok("5. gli altri capitoli restano senza testo", drafts.chapters.find(c => c.id === 107).paragraphs.length === 0);

store.chapterApprove(NODE);
ok("6. approvazione finale", chapter().status === "approved", chapter().status);
ok("6. il contatore delle bozze cresce", store.chaptersProgress().approved >= 1);

/* ------------------------------------------------------- correzione nelle bozze */
store.setText(4, "Testo corretto a mano.");
ok("7. una correzione toglie l’approvazione", chapter().status === "handed", chapter().status);
store.chapterUndo(NODE);
ok("7. Annulla del capitolo toglie l’ultima approvazione", chapter().status === "handed", chapter().status);
store.chapterApprove(NODE);
store.undo(4);
ok("7b. Annulla del paragrafo rimette testo e approvazione",
  view(4).text === "Testo italiano del paragrafo 4." && chapter().status === "approved", chapter().status);
store.chapterReopen(NODE);
ok("8. «Riapri la revisione» torna al lavoro", chapter().status === "pronto", chapter().status);

/* ------------------------------------------------------- proposta superata */
out = store.chapterTranslate(NODE, {
  provider: "demo",
  titolo: "",
  paragrafi: [],
  proposte: [{ id: 5, from: "Testo italiano del paragrafo 5.", to: "Altro.", why: "prova" }]
});
ok("9. una nuova traduzione propone sul testo che c’è", out.open === 1, `open=${out.open}`);
store.setText(5, "Testo riscritto da zero.");
ok("9. una correzione a mano rende la proposta «superata»", view(5).open === 0 && view(5).edits.every(e => e.st !== "pend"));

/* ------------------------------------------------------- rifiuta tutte */
store.chapterTranslate(NODE, {
  provider: "demo",
  titolo: "",
  paragrafi: [],
  proposte: [
    { id: 3, from: view(3).text, to: view(3).text + " Uno.", why: "prova" },
    { id: 4, from: view(4).text, to: view(4).text + " Due.", why: "prova" }
  ]
});
ok("10. due proposte aperte", chapter().open === 2, `open=${chapter().open}`);
const rejected = store.rejectAllInChapter(NODE);
ok("10. «Rifiuta tutte» le chiude", rejected.rejected === 2 && rejected.open === 0, JSON.stringify({ r: rejected.rejected, o: rejected.open }));
ok("10. il capitolo torna «Pronto»", chapter().status === "pronto", chapter().status);
ok("10. la parte rifiutata resta marcata «rej»", view(3).segs.some(s => s.st === "rej"),
  JSON.stringify(view(3).segs.map(s => s.st || "-")));
ok("10. la proposta rifiutata si può riaprire", view(3).edits.some(e => e.st === "rej"));

/* ------------------------------------------------------- capitolo parziale */
store.reset(6);
ok("11. con un paragrafo vuoto il capitolo è «Parziale»", chapter().status === "parziale", chapter().status);
blocked = false;
try { store.chapterHandoff(NODE); } catch (e) { blocked = e.status === 409 && /Mancano/.test(e.message); }
ok("11. la consegna dice quali paragrafi mancano", blocked);

/* ------------------------------------------------------- titolo a mano */
store.setChapterTitle(NODE, "Capitolo VI — Il maiale e il pepe");
ok("12. il titolo si corregge a mano", chapter().titleIt === "Capitolo VI — Il maiale e il pepe", chapter().titleIt);

/* ------------------------------------------------------- chat del capitolo */
const beforeChat = view(3).text;
const chatOut = {
  provider: "demo",
  answer: "Ho cambiato una frase.",
  edits: [{ pid: 3, from: beforeChat.split(" ").slice(0, 2).join(" "), to: "Nuove parole", why: "prova" }],
  rule: null
};
const afterChat = store.addChapterChatFromHelper(NODE, chatOut);
ok("13. la chat cambia il testo del paragrafo giusto", view(3).text !== beforeChat && view(3).text.startsWith("Nuove parole"), view(3).text.slice(0, 40));
ok("13. il messaggio resta nella chat del capitolo", afterChat.chat.length >= 1);
const last = afterChat.chat[afterChat.chat.length - 1];
store.undoChapterChat(NODE, last.id);
ok("14. Annulla della chat rimette il testo", view(3).text === beforeChat, view(3).text.slice(0, 40));

/* il paragrafo 6 era vuoto: lo riempio per poter consegnare */
store.chapterTranslate(NODE, { provider: "demo", titolo: "", paragrafi: [{ id: 6, testo: "Paragrafo sei." }], proposte: [] }, [6]);

/* ------------------------------------------------------- chat su approvato */
store.chapterHandoff(NODE);
store.chapterApprove(NODE);
ok("15. capitolo approvato prima della chat", chapter().status === "approved");
store.addChapterChatFromHelper(NODE, {
  provider: "demo",
  answer: "ok",
  edits: [{ pid: 3, from: view(3).text.split(" ").slice(0, 2).join(" "), to: "Cambiato", why: "prova" }],
  rule: null
});
ok("15. una modifica dalla chat riporta il capitolo nelle bozze", chapter().status === "handed", chapter().status);

/* ------------------------------------------------------- paragrafo: annulla e ripeti */
store.reset(3);
const BASE = "Alice stava cominciando a sentirsi stanca.";
store.setText(3, BASE);
store.setText(3, BASE + " Aggiunta.");
ok("16. correzione a mano e registro", view(3).text.endsWith("Aggiunta.") && view(3).canUndo);
store.undo(3);
ok("16. Annulla del paragrafo", view(3).text === BASE);
store.redo(3);
ok("16. Ripeti del paragrafo", view(3).text.endsWith("Aggiunta."));

/* ------------------------------------------------------- regole del libro */
const before = store.memory().rules.length;
const added = store.addRule({ text: "Regola di prova e2e", avoid: "" });
store.deleteRule(added.added);
let mem = store.memory();
ok("17. la regola eliminata va nel cesto", mem.rules.length === before && mem.trash.some(t => t.id === added.added));
store.restoreRule(added.added);
mem = store.memory();
ok("18. Ripristina rimette la regola", mem.rules.some(r => r.id === added.added));
store.deleteRule(added.added);

/* ------------------------------------------------------- salvataggio su disco */
const saved = JSON.parse(fs.readFileSync(path.join(TMP, "data", "state.json"), "utf8"));
ok("19. lo stato è su disco con le cronologie dei capitoli", !!saved.chapters && Object.keys(saved.chapters).length > 0);
ok("19. i paragrafi restano salvati", !!saved.paragraphs["3"]);

/* ----------------------------------------------- escludi e rimetti un blocco */
const blocco7 = () => store.projectInfo().blocks.find(b => b.id === 7);
const source7 = blocco7().source;
store.setBlock({ id: 7, kind: "skip" });
ok("20. «Escludi» mette da parte il blocco", blocco7().kind === "skip", blocco7().kind);
store.setBlock({ id: 7, kind: "text" });
ok("20. «Rimetti» riporta il blocco nel testo", blocco7().kind === "text", blocco7().kind);
ok("20. «Rimetti» non perde il testo originale", blocco7().source === source7, String(blocco7().source).slice(0, 40));

fs.rmSync(TMP, { recursive: true, force: true });
console.log(`\n${pass}/${pass + fail} test superati`);
process.exit(fail ? 1 : 0);
