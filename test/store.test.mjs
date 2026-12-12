/**
 * Test del server sull'andata e ritorno del lavoro, compreso il caso della
 * chat su un paragrafo approvato: le proposte si devono poter decidere.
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

const block = store.projectInfo().blocks.find(b => b.kind === "text");
if (!block) {
  console.log("Nessun paragrafo di testo: impossibile provare.");
  process.exit(1);
}
const id = block.id;
const BASE = "Alice stava cominciando a sentirsi molto stanca di stare seduta.";
const FROM = "Alice stava cominciando";
const view = () => store.view(id);
/** Le prime parole del testo di adesso: la chat cambia solo stringhe che esistono. */
const firstWords = () => view().text.trim().split(/\s+/).slice(0, 3).join(" ");

/* ---------------------------------------------------- punto di partenza */
store.reset(id);
store.setText(id, BASE);
ok("0. punto di partenza pulito", view().text === BASE && view().status === "ready", view().status);

/* ---------------------------------------------------- correzione a mano */
store.setText(id, BASE + " Aggiunta.");
ok("1. la correzione a mano cambia il testo", view().text.endsWith("Aggiunta."));
ok("1. il registro segna l’azione", view().canUndo && view().history.length > 0);

store.undo(id);
ok("2. Annulla riporta il testo di prima", view().text === BASE, view().text.slice(-20));
ok("2. ora si può ripetere", view().canRedo);

store.redo(id);
ok("3. Ripeti rimette la correzione", view().text.endsWith("Aggiunta."));

store.undo(id);
ok("4. secondo Annulla torna al testo iniziale", view().text === BASE);

/* ---------------------------------------------------- consegna e approvazione */
store.handoff(id);
ok("5. consegna all’editor", view().handed === true);

store.approve(id);
ok("6. approvazione", view().approved === true);

store.reopen(id);
ok("7. Riapri funziona anche dopo l’approvazione", view().approved === false && view().handed === false,
  `approved=${view().approved} handed=${view().handed}`);

store.undo(id);
ok("7b. Annulla rimette l’approvazione", view().approved === true);

store.redo(id);
ok("7c. Ripeti riapre di nuovo", view().approved === false);

/* ---------------------------------------------------- proposte e decisioni */
store.suggestionsMerged(id, { text: "", edits: [{ from: FROM, to: "PROVA", why: "test", kind: "idiomatico" }] });
let v = view();
ok("8. la proposta è aperta", v.open === 1, `open=${v.open}`);

const editId = v.edits.find(e => e.st === "pend").id;
store.decide(id, editId, "accept");
ok("9. accettare cambia il testo", view().text.includes("PROVA"));

store.decide(id, editId, "undo");
ok("10. Annulla la decisione rimette la proposta in attesa",
  view().edits.find(e => e.id === editId).st === "pend");

store.decideAll(id, "accept");
ok("11. Accetta tutte", view().open === 0 && view().text.includes("PROVA"), `open=${view().open}`);

/* ---------------------------------------------------- chat su paragrafo approvato */
store.handoff(id);
store.approve(id);
ok("12. di nuovo approvato", view().approved === true);

store.addChatFromHelper(id, { answer: "ok", edits: [{ from: firstWords(), to: "CHAT", why: "test" }], rule: null });
v = view();
let last = v.chat[v.chat.length - 1];
ok("13. la chat non tocca un paragrafo approvato", v.text.includes("PROVA") && !v.text.includes("CHAT"));
ok("13. le modifiche diventano proposte", v.open === 1 && last.held === true, `open=${v.open} held=${last.held}`);
ok("13. l’approvazione resta", v.approved === true);

/* il difetto: prima «Accetta» rispondeva «paragrafo approvato» */
const heldEdit = v.edits.find(e => e.st === "pend").id;
ok("14. Accetta su un paragrafo approvato adesso funziona",
  noThrow("decide", () => store.decide(id, heldEdit, "accept")));
v = view();
ok("14. il testo cambia davvero", v.text.includes("CHAT"), v.text.slice(0, 40));
ok("14. il paragrafo si riapre da solo", v.approved === false && v.handed === false,
  `approved=${v.approved} handed=${v.handed}`);

store.undo(id);
v = view();
ok("15. Annulla rimette approvazione e proposta", v.approved === true && v.open === 1,
  `approved=${v.approved} open=${v.open}`);

/* con il pulsante della chat: riapri, poi decidi */
store.reopen(id);
ok("16. «Riapri e decidi» riapre il paragrafo", view().approved === false && view().handed === false);
const heldEdit2 = view().edits.find(e => e.st === "pend").id;
ok("16. dopo la riapertura Accetta funziona",
  noThrow("decide", () => store.decide(id, heldEdit2, "accept")) && view().text.includes("CHAT"));

/* ---------------------------------------------------- rifiuto su approvato */
store.handoff(id);
store.approve(id);
store.addChatFromHelper(id, { answer: "ok", edits: [{ from: firstWords(), to: "RIFIUTO", why: "test" }], rule: null });
const heldEdit3 = view().edits.find(e => e.st === "pend").id;
ok("17. Rifiuta su un paragrafo approvato funziona",
  noThrow("decide", () => store.decide(id, heldEdit3, "reject")));
v = view();
ok("17. la proposta risulta rifiutata", v.edits.find(e => e.id === heldEdit3).st === "rej");
ok("17. anche il rifiuto riapre il paragrafo", v.approved === false);

/* ---------------------------------------------------- decidi tutte su approvato */
store.handoff(id);
store.approve(id);
store.addChatFromHelper(id, { answer: "ok", edits: [{ from: firstWords(), to: "TUTTE1", why: "test" }], rule: null });
store.addChatFromHelper(id, { answer: "ok", edits: [{ from: firstWords(), to: "TUTTE2", why: "test" }], rule: null });
v = view();
ok("18. due proposte aperte su un paragrafo approvato", v.open === 2 && v.approved === true, `open=${v.open}`);
ok("18. Decidi tutte funziona", noThrow("decideAll", () => store.decideAll(id, "accept")));
v = view();
ok("18. il paragrafo si riapre", v.approved === false && v.open <= 1,
  `approved=${v.approved} open=${v.open}`);

/* ---------------------------------------------------- chat su paragrafo aperto */
store.reopen(id);
if (view().handed) store.reopen(id);
store.addChatFromHelper(id, { answer: "ok", edits: [{ from: firstWords(), to: "APPLICA", why: "test" }], rule: null });
v = view();
last = v.chat[v.chat.length - 1];
ok("19. su un paragrafo aperto la chat applica", v.text.includes("APPLICA"), v.text.slice(0, 40));
ok("19. il messaggio non è «held»", last.held === false);

store.undoChat(id, last.id);
ok("20. Annulla della chat riporta il testo", !view().text.includes("APPLICA"));

/* ---------------------------------------------------- regole */
const before = store.memory().rules.length;
const added = store.addRule({ text: "Regola di prova e2e", avoid: "" });
store.deleteRule(added.added);
let mem = store.memory();
ok("21. la regola eliminata va nel cesto", mem.rules.length === before && mem.trash.some(t => t.id === added.added));
store.restoreRule(added.added);
mem = store.memory();
ok("22. Ripristina rimette la regola", mem.rules.some(r => r.id === added.added));
store.deleteRule(added.added);

/* ---------------------------------------------------- ricomincia */
store.reset(id);
ok("23. Ricomincia svuota il paragrafo", view().text === "" && view().status === "empty");
store.undo(id);
ok("23b. Annulla riporta il testo dopo Ricomincia", view().text.length > 0);

/* ---------------------------------------------------- registro */
for (let i = 0; i < 30; i++) store.setText(id, "riga " + i);
ok("24. il registro tiene al massimo 20 azioni", view().history.length === 20, `${view().history.length}`);

fs.rmSync(TMP, { recursive: true, force: true });
console.log(`\n${pass}/${pass + fail} test superati`);
process.exit(fail ? 1 : 0);
