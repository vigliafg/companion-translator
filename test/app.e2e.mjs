/**
 * Prova end-to-end sull'app VERA (non sul mockup).
 *
 * Apre l'interfaccia in Chrome, clicca come un traduttore e controlla sia lo
 * schermo sia lo stato del server. Copre:
 *   - approva
 *   - annulla (↶) e ripeti (↷)
 *   - riapri dopo l'approvazione
 *   - annulla la decisione su una proposta accettata
 *
 * Lavora su una copia di `server/`, `web/` e `data/` in una cartella
 * temporanea, con il provider demo: il libro vero non viene toccato e non si
 * fanno chiamate all'AI.
 *
 * Prima:  npm install
 * Poi:    npm run test:e2e
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";
import { chromium } from "playwright-core";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "ct-e2e-app-"));
const PORT = Number(process.env.E2E_PORT || 8799);
const BASE = `http://127.0.0.1:${PORT}/`;
const CHROME = process.env.CHROME_PATH || "/usr/bin/google-chrome";

const T1 = "Alice stava cominciando a sentirsi stanca.";
const T2 = "Non c'era niente di straordinario.";

let pass = 0, fail = 0;
function ok(name, cond, detail = "") {
  if (cond) { pass++; console.log("PASS  " + name); }
  else { fail++; console.log("FAIL  " + name + (detail ? "  · " + detail : "")); }
}

/* ---------------------------------------------- copia dei file e stato noto */
for (const d of ["server", "web", "data"]) {
  fs.cpSync(path.join(ROOT, d), path.join(TMP, d), { recursive: true });
}
const stateFile = path.join(TMP, "data", "state.json");
const state = JSON.parse(fs.readFileSync(stateFile, "utf8"));
state.paragraphs["1"] = {
  id: 1, base: T1, edits: [], handed: false, approved: true,
  manual: false, askedFor: "", sig: [], notes: [], chat: []
};
state.paragraphs["2"] = {
  id: 2, base: T2, handed: false, approved: false, manual: false, askedFor: T2,
  sig: [], notes: [], chat: [],
  edits: [{ id: "e2a", h: "ai", kind: "idiomatico", from: "niente", to: "nulla", why: "Più naturale.", st: "pend" }]
};
fs.writeFileSync(stateFile, JSON.stringify(state, null, 1));

/* ------------------------------------------------------------- server demo */
const server = spawn(process.execPath, ["server/index.mjs"], {
  cwd: TMP,
  env: { ...process.env, PORT: String(PORT), OPENAI_API_KEY: "", OPENAI_BASE_URL: "" }
});
server.stdout.on("data", d => process.stdout.write("[server] " + d));
server.stderr.on("data", d => process.stderr.write("[server] " + d));

async function up() {
  for (let i = 0; i < 60; i++) {
    try {
      const r = await fetch(BASE);
      if (r.ok) return true;
    } catch { /* ancora no */ }
    await new Promise(r => setTimeout(r, 250));
  }
  return false;
}

let browser = null;
function clean() {
  try { browser?.close(); } catch { /* già chiuso */ }
  try { server.kill(); } catch { /* già fermo */ }
  fs.rmSync(TMP, { recursive: true, force: true });
}
process.on("exit", clean);
process.on("SIGINT", () => { clean(); process.exit(130); });

try {
  if (!(await up())) throw new Error(`il server non risponde su ${BASE}`);
  console.log("server pronto su " + BASE);

  browser = await chromium.launch({ executablePath: CHROME, headless: true, args: ["--no-sandbox"] });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.setDefaultTimeout(8000);
  // Un 404 per favicon.ico è normale: la pagina non lo chiede via <link>.
  const pageErrors = [];
  page.on("pageerror", e => pageErrors.push("errore: " + e.message));
  page.on("response", r => {
    if (r.status() >= 400 && !/favicon\.ico$/.test(r.url())) pageErrors.push(`HTTP ${r.status()} ${r.url()}`);
  });

  const pill = () => page.textContent("#apPill").then(t => t.trim());
  const waitPill = (want) => page.waitForFunction(
    w => document.querySelector("#apPill")?.textContent.trim() === w, want);
  const view = (id) => page.evaluate(async i => (await (await fetch("/api/paragraphs/" + i)).json()).paragraph, id);
  const text = () => page.textContent("#apText");

  await page.goto(BASE, { waitUntil: "networkidle" });
  await waitPill("Approvato");

  /* ------------------------------------------------ 1. riapri dopo l'approvazione */
  ok("1. si parte con il paragrafo approvato", await pill() === "Approvato");
  let v = await view(1);
  ok("1. il server dice approvato", v.approved === true && v.handed === false);

  await page.click("#reopenBtn");
  await waitPill("Pronto");
  v = await view(1);
  ok("2. «Riapri il paragrafo» toglie l’approvazione", v.approved === false && v.handed === false,
    `approved=${v.approved} handed=${v.handed}`);
  ok("2. il registro segna la riapertura", v.history.length === 1, JSON.stringify(v.history));
  ok("2. compare «Passa all’editor»", await page.isVisible("#handoffBtn"));

  /* ------------------------------------------------ 2. consegna e approvazione */
  await page.click("#handoffBtn");
  await waitPill("Consegnato");
  ok("3. la consegna funziona", (await view(1)).handed === true);
  ok("3. compare «Approva il paragrafo»", await page.isVisible("#approveBtn"));

  await page.click("#approveBtn");
  await waitPill("Approvato");
  ok("4. «Approva il paragrafo» approva", (await view(1)).approved === true);

  /* ------------------------------------------------ 3. annulla */
  await page.click("#undoBtn");
  await waitPill("Consegnato");
  v = await view(1);
  ok("5. Annulla toglie l’approvazione", v.approved === false && v.handed === true);

  /* ------------------------------------------------ 4. ripeti */
  await page.click("#redoBtn");
  await waitPill("Approvato");
  ok("6. Ripeti rimette l’approvazione", (await view(1)).approved === true);

  /* ------------------------------------------------ 5. catena di annullamenti */
  await page.click("#undoBtn");
  await waitPill("Consegnato");
  await page.click("#undoBtn");
  await waitPill("Pronto");
  v = await view(1);
  ok("7. due Annulla tolgono anche la consegna", v.approved === false && v.handed === false);
  await page.click("#undoBtn");
  await waitPill("Approvato");
  v = await view(1);
  ok("8. tre Annulla riportano l’approvazione di partenza",
    v.approved === true && v.handed === false && v.history.length === 0);
  ok("8. il testo non è cambiato", (await text()).trim() === T1, await text());
  ok("8. niente errori di pagina finora", pageErrors.length === 0, pageErrors.join(" | "));

  /* ------------------------------------------------ 6. paragrafo con una proposta */
  await page.click('.leaf[data-pid="2"]');
  await page.waitForFunction(() => document.querySelector("#apText")?.innerText.includes("niente"));
  ok("9. si passa al paragrafo 2", (await pill()) === "Bozza", await pill());
  ok("9. la proposta è colorata nel testo", await page.isVisible("#apText .w.pend"));

  /* ------------------------------------------------ 7. annulla la decisione */
  await page.click("#apText .w.pend");
  await page.waitForSelector("#pop.on [data-acc]");
  ok("10. la scheda della proposta si apre", await page.isVisible("#pop [data-acc]"));

  await page.click("#pop [data-acc]");
  await page.waitForFunction(() => document.querySelector("#apText")?.innerText.includes("nulla"));
  v = await view(2);
  ok("11. Accetta cambia il testo", (await text()).trim() === "Non c'era nulla di straordinario.", await text());
  ok("11. la proposta risulta accettata", v.edits.find(e => e.id === "e2a")?.st === "acc",
    JSON.stringify(v.edits));

  await page.click("#apText [data-eid]");
  await page.waitForSelector("#pop.on [data-undecide]");
  ok("12. la scheda mostra «Annulla la decisione»", await page.isVisible("#pop [data-undecide]"));

  await page.click("#pop [data-undecide]");
  await page.waitForFunction(() => document.querySelector("#apText")?.innerText.includes("niente"));
  v = await view(2);
  ok("13. Annulla la decisione rimette il testo di prima",
    (await text()).trim() === T2, await text());
  ok("13. la proposta torna in attesa", v.edits.find(e => e.id === "e2a")?.st === "pend",
    JSON.stringify(v.edits));
  ok("13. niente errori di pagina", pageErrors.length === 0, pageErrors.join(" | "));
} catch (e) {
  fail++;
  console.log("FAIL  eccezione: " + e.message);
} finally {
  clean();
}

console.log(`\n${pass}/${pass + fail} test superati`);
process.exit(fail ? 1 : 0);
