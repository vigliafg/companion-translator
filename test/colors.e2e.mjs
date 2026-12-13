/**
 * Prova end-to-end dei colori delle proposte nel pannello Traduzione.
 *
 * Controlla le regole:
 *   - grigio = proposta in attesa
 *   - verde  = proposta accettata (testo sostituito)
 *   - rosso  = proposta rifiutata (testo mantenuto, NON barrato)
 *   - dopo «Accetta» il grigio sparisce e il testo accettato è verde
 *   - nessun grigio resta sopra un testo già accettato
 *
 * Lavora su una copia di `server/`, `web/` e `data/` in una cartella
 * temporanea, con paragrafi preparati a mano: il libro vero non viene toccato
 * e non si fanno chiamate all'AI.
 *
 * Prima:  npm install
 * Poi:    npm run test:e2e:colori
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";
import { chromium } from "playwright-core";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "ct-e2e-colori-"));
const PORT = Number(process.env.E2E_PORT || 8798);
const BASE = `http://127.0.0.1:${PORT}/`;
const CHROME = process.env.CHROME_PATH || "/usr/bin/google-chrome";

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
const blank = id => ({
  id, base: "", edits: [], handed: false, approved: false,
  manual: false, askedFor: "", sig: [], notes: [], chat: [], history: [], future: []
});
for (const k of Object.keys(state.paragraphs)) state.paragraphs[k] = blank(Number(k));
state.chapters = {};

const edit = (id, from, to, st = "pend") => ({
  id, h: "ai", kind: "idiomatico", from, to, why: "prova", warn: null, st
});

/* 3: due proposte indipendenti. */
state.paragraphs[3] = {
  ...blank(3),
  base: "Il gatto rispose: «Non mi importa». Poi rise.",
  edits: [edit("c3a", "rispose", "disse"), edit("c3b", "rise", "sorrise")]
};
/* 4: una proposta già accettata e una nuova che parla del suo stesso testo.
 *  La seconda non deve colorarsi di grigio sopra il verde: non si può applicare. */
state.paragraphs[4] = {
  ...blank(4),
  base: "Il gatto rise piano e uscì.",
  edits: [
    edit("c4a", "rise piano", "rise forte", "acc"),
    edit("c4b", "rise forte", "rise forte davvero")
  ]
};
/* 5: una proposta da rifiutare. */
state.paragraphs[5] = {
  ...blank(5),
  base: "La regina disse: «Tagliatele la testa».",
  edits: [edit("c5a", "Tagliatele la testa", "Le taglino la testa")]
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

const para = id => fetch(`${BASE}api/paragraphs/${id}`).then(r => r.json()).then(d => d.paragraph);

try {
  if (!(await up())) throw new Error(`il server non risponde su ${BASE}`);
  console.log("server pronto su " + BASE);

  browser = await chromium.launch({ executablePath: CHROME, headless: true, args: ["--no-sandbox"] });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.setDefaultTimeout(10000);
  const pageErrors = [];
  page.on("pageerror", e => pageErrors.push("errore: " + e.message));
  page.on("response", r => {
    if (r.status() >= 400 && !/favicon\.ico$/.test(r.url())) pageErrors.push(`HTTP ${r.status()} ${r.url()}`);
  });

  const block = pid => `#apList .ap-block[data-apid="${pid}"]`;
  const pendIds = pid => page.$$eval(`${block(pid)} .w.pend`, els =>
    [...new Set(els.flatMap(el => (el.dataset.ids || "").split(",").filter(Boolean)))]);
  const colors = pid => page.$$eval(`${block(pid)} .w`, els => els
    .map(el => ({ t: el.textContent, cls: el.className }))
    .filter(x => /(^|\s)(pend|acc|rej)(\s|$)/.test(x.cls)));

  await page.goto(BASE, { waitUntil: "networkidle" });
  await page.waitForTimeout(300);
  await page.click('#tree .unit-h[data-unit="106"]');
  await page.waitForSelector(`${block(3)} .w.pend`);

  /* ------------------------------------------------- 1. grigio = in attesa */
  const p3gray = await pendIds(3);
  ok("1. il paragrafo 3 mostra due proposte grigie", p3gray.length === 2, JSON.stringify(p3gray));
  const p3v = await para(3);
  ok("1. il server le tiene aperte", p3v.open === 2, String(p3v.open));
  ok("1. i grigi della pagina sono quelli aperti sul server",
    p3gray.sort().join() === p3v.edits.filter(e => e.st === "pend").map(e => e.id).sort().join(),
    `${p3gray.join()} / ${p3v.edits.map(e => e.id + ":" + e.st).join(" ")}`);

  /* ------------------------- 2. niente grigio sopra un testo già accettato */
  const p4v = await para(4);
  ok("2. il testo accettato del paragrafo 4 è verde",
    p4v.segs.some(s => s.st === "acc" && s.t === "rise forte"),
    JSON.stringify(p4v.segs.map(s => s.t + ":" + (s.st || "-"))));
  ok("2. la proposta che parla del testo accettato non resta grigia",
    !p4v.segs.some(s => s.st === "pend"),
    JSON.stringify(p4v.segs.map(s => s.t + ":" + (s.st || "-"))));
  ok("2. la pagina non mostra grigi nel paragrafo 4",
    (await pendIds(4)).length === 0, JSON.stringify(await pendIds(4)));
  ok("2. il verde del paragrafo 4 si vede",
    (await colors(4)).some(c => /\bacc\b/.test(c.cls) && c.t.includes("rise forte")),
    JSON.stringify(await colors(4)));

  /* ------------------------------------ 3. accetta: il grigio diventa verde */
  await page.locator(`${block(3)} .w.pend[data-ids*="c3a"]`).hover();
  await page.waitForSelector('#pop [data-acc="c3a"]');
  await page.click('#pop [data-acc="c3a"]');
  await page.waitForTimeout(600);
  const afterAcc = await colors(3);
  ok("3. la proposta accettata è verde",
    afterAcc.some(c => /\bacc\b/.test(c.cls) && c.t === "disse"), JSON.stringify(afterAcc));
  ok("3. l’altra proposta resta grigia",
    afterAcc.some(c => /\bpend\b/.test(c.cls) && c.t === "rise"), JSON.stringify(afterAcc));
  const p3after = await para(3);
  ok("3. sul server resta una sola proposta aperta", p3after.open === 1, String(p3after.open));
  ok("3. i grigi della pagina calano con quelli del server",
    (await pendIds(3)).join() === p3after.edits.filter(e => e.st === "pend").map(e => e.id).join(),
    `${(await pendIds(3)).join()} / ${p3after.edits.map(e => e.id + ":" + e.st).join(" ")}`);

  /* ------------------------------------ 4. la seconda accettata diventa verde */
  await page.locator(`${block(3)} .w.pend[data-ids*="c3b"]`).hover();
  await page.waitForSelector('#pop [data-acc="c3b"]');
  await page.click('#pop [data-acc="c3b"]');
  await page.waitForTimeout(600);
  const p3done = await para(3);
  ok("4. dopo la seconda accettazione non restano grigi",
    (await pendIds(3)).length === 0 && p3done.open === 0,
    JSON.stringify(await colors(3)));
  ok("4. le due parti accettate sono verdi",
    (await colors(3)).filter(c => /\bacc\b/.test(c.cls)).length === 2, JSON.stringify(await colors(3)));

  /* ---------------------------------- 5. rifiuta: rosso, testo non barrato */
  await page.locator(`${block(5)} .w.pend[data-ids*="c5a"]`).hover();
  await page.waitForSelector('#pop [data-rej="c5a"]');
  await page.click('#pop [data-rej="c5a"]');
  await page.waitForTimeout(600);
  const p5v = await para(5);
  ok("5. la proposta rifiutata è rossa",
    p5v.segs.some(s => s.st === "rej" && s.t === "Tagliatele la testa"),
    JSON.stringify(p5v.segs.map(s => s.t + ":" + (s.st || "-"))));
  ok("5. il testo rifiutato resta intatto", p5v.text.includes("Tagliatele la testa"), p5v.text);
  const deco = await page.$eval(`${block(5)} .w.rej`, el => getComputedStyle(el).textDecorationLine);
  ok("5. il rosso non è barrato", deco === "none", deco);
  ok("5. la pagina non mostra più grigi nel paragrafo 5",
    (await pendIds(5)).length === 0, JSON.stringify(await pendIds(5)));

  /* --------------------- 6. «Annulla la decisione»: il rosso torna grigio */
  await page.locator(`${block(5)} .w.rej`).hover();
  await page.waitForSelector('#pop [data-undecide="c5a"]');
  await page.click('#pop [data-undecide="c5a"]');
  await page.waitForTimeout(600);
  ok("6. la proposta annullata torna grigia",
    (await pendIds(5)).includes("c5a"), JSON.stringify(await colors(5)));

  /* ------------------------------------------- 7. nessun errore di pagina */
  ok("7. niente errori di pagina", pageErrors.length === 0, pageErrors.join(" | "));
} catch (e) {
  fail++;
  console.log("FAIL  eccezione: " + e.message);
} finally {
  clean();
}

console.log(`\n${pass}/${pass + fail} test superati`);
process.exit(fail ? 1 : 0);
