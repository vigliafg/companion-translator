/**
 * Prova end-to-end sull'app VERA, con il capitolo come unità di lavoro.
 *
 * Apre l'interfaccia in Chrome, clicca come un traduttore e controlla sia lo
 * schermo sia lo stato del server. Copre:
 *   - traduzione del capitolo
 *   - scheda della proposta al passaggio del mouse, accetta
 *   - «Rifiuta tutte», «Chiudi la revisione»
 *   - vista Bozze: approvazione finale, correzione che toglie l'✓
 *   - selezione di una parte → citazione nella chat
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

const chapter = id => fetch(`${BASE}api/chapters/${id}`).then(r => r.json());

async function waitStatus(id, want, ms = 8000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    const v = await chapter(id);
    if (v.status === want) return true;
    await new Promise(r => setTimeout(r, 150));
  }
  return false;
}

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

  const pill = () => page.textContent("#chPill").then(t => t.trim());
  const waitPill = want => page.waitForFunction(
    w => document.querySelector("#chPill")?.textContent.trim() === w, want, { timeout: 15000 });

  await page.goto(BASE, { waitUntil: "networkidle" });
  await page.waitForTimeout(300);

  /* ------------------------------------------------ 1. albero e primo capitolo */
  ok("1. l’albero elenca capitoli e sottocapitoli", await page.locator("#tree .unit-h").count() === 9,
    String(await page.locator("#tree .unit-h").count()));
  ok("1. il primo capitolo è vuoto", (await pill()) === "Vuoto", await pill());

  /* ------------------------------------------------ 2. traduzione del capitolo */
  await page.click("#chGo");
  ok("2. la traduzione porta il capitolo a «Pronto»", await waitStatus(101, "pronto"));
  ok("2. il piè lo dice", await waitPill("Pronto"));
  ok("2. i paragrafi tradotti si vedono", await page.locator("#apList .ap-block").count() === 2,
    String(await page.locator("#apList .ap-block").count()));

  /* ------------------------------------------------ 3. chiudi la revisione */
  await page.click("#chClose");
  ok("3. «Chiudi la revisione» porta il capitolo nelle bozze", await waitStatus(101, "handed"));
  ok("3. lo stato in testa cambia", await waitPill("Nelle bozze"));

  /* ------------------------------------------------ 4. capitolo con proposte */
  await page.click('#tree .unit-h[data-unit="106"]');
  await page.waitForTimeout(400);
  ok("4. si apre il capitolo 106", (await page.textContent("#chTitle")).includes("Maiale"), await page.textContent("#chTitle"));
  await page.click("#chGo");
  ok("4. il capitolo con proposte è «In revisione»", await waitStatus(106, "revisione"));
  await page.waitForSelector("#apList .w.pend");
  ok("4. le proposte sono colorate", await page.locator("#apList .w.pend").count() > 0);

  /* ------------------------------------------------ 5. scheda al passaggio del mouse */
  await page.locator("#apList .w.pend").first().hover();
  await page.waitForSelector("#pop.on [data-acc]");
  ok("5. la scheda si apre passando il mouse", await page.isVisible("#pop [data-acc]"));
  const openBefore = (await chapter(106)).open;
  await page.click("#pop [data-acc]");
  await page.waitForTimeout(600);
  const openAfter = (await chapter(106)).open;
  ok("5. Accetta chiude una proposta", openAfter === openBefore - 1, `${openBefore} → ${openAfter}`);

  /* ------------------------------------------------ 6. rifiuta tutte */
  await page.click("#chRejAll");
  ok("6. «Rifiuta tutte» azzera le proposte", await waitStatus(106, "pronto"));
  const noteOk = await page.waitForFunction(
    () => document.querySelector("#chNote")?.textContent.includes("Nessuna proposta"), null, { timeout: 8000 }
  ).then(() => true).catch(() => false);
  ok("6. il piè lo conferma", noteOk, await page.textContent("#chNote"));

  await page.click("#chClose");
  ok("6. il capitolo passa nelle bozze", await waitStatus(106, "handed"));

  /* ------------------------------------------------ 7. vista bozze */
  await page.click('[data-mode="bozze"]');
  await page.waitForTimeout(600);
  ok("7. la vista Bozze mostra i capitoli in sequenza", await page.locator("#draftsBody .draft-ch").count() === 4,
    String(await page.locator("#draftsBody .draft-ch").count()));
  ok("7. il contatore parte da 0", (await page.textContent("#drMeta")).startsWith("0/4"), await page.textContent("#drMeta"));
  ok("7. l’indice elenca i capitoli", await page.locator("#draftList .dr-row").count() === 4);

  /* ------------------------------------------------ 8. approvazione finale */
  await page.click('[data-dr-ok="106"]');
  ok("8. «Approva il capitolo» chiude il capitolo", await waitStatus(106, "approved"));
  await page.waitForTimeout(500);
  ok("8. il contatore cresce", (await page.textContent("#drMeta")).startsWith("1/4"), await page.textContent("#drMeta"));

  /* ------------------------------------------------ 9. inglese a portata di mano */
  await page.click('#draftsBody .draft-ch[data-ch="106"] .draft-p [data-en]');
  await page.waitForTimeout(120);
  ok("9. «EN» mostra l’originale", await page.locator("#draftsBody .draft-en:not([hidden])").count() === 1);

  /* ------------------------------------------------ 10. correzione nelle bozze */
  const el = page.locator('#draftsBody .draft-ch[data-ch="106"] .ap-text').first();
  await el.click();
  await el.evaluate(node => {
    node.innerText = node.innerText + " Aggiunta.";
    node.dispatchEvent(new Event("input", { bubbles: true }));
    node.blur();
  });
  ok("10. una correzione riporta il capitolo nelle bozze", await waitStatus(106, "handed"));
  await page.waitForTimeout(400);
  ok("10. il contatore scende", (await page.textContent("#drMeta")).startsWith("0/4"), await page.textContent("#drMeta"));

  /* ------------------------------------------------ 11. selezione → chat */
  await page.evaluate(() => {
    const el = document.querySelector("#draftsBody .ap-text");
    const text = el.firstChild || el;
    const range = document.createRange();
    range.setStart(text, 0);
    range.setEnd(text, Math.min(18, (text.textContent || "").length));
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
    document.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
  });
  await page.waitForTimeout(300);
  ok("11. al rilascio compare la barra con due scelte", await page.isVisible("#selbar"));
  ok("11. la citazione non entra da sola nel prompt", !(await page.isVisible("#quote")));
  await page.click("#sbYes");
  await page.waitForTimeout(250);
  ok("11. la selezione diventa una citazione nel box del prompt", await page.isVisible("#quote"));
  ok("11. la citazione sta dentro il compositore", await page.locator(".composer #quote").count() === 1);
  ok("11. la citazione dice dove", (await page.textContent("#quoteWhere")).includes("paragrafo"), await page.textContent("#quoteWhere"));

  await page.fill("#chatIn", "Rendi più asciutta questa parte.");
  await page.press("#chatIn", "Enter");
  await page.waitForTimeout(900);
  ok("11. la chat risponde", await page.locator("#dockBody .msg").count() === 2,
    String(await page.locator("#dockBody .msg").count()));
  ok("11. l’aiutante parla in italiano", (await page.textContent("#dockBody")).includes("Aiutante"));

  /* ------------------------------------------------ 12. ritorno al lavoro */
  await page.click('[data-mode="lavoro"]');
  await page.waitForTimeout(500);
  ok("12. si torna al capitolo di prima", (await pill()) === "Nelle bozze", await pill());
  ok("12. l’originale è di nuovo visibile", await page.locator("#srcText .src-block").count() === 4,
    String(await page.locator("#srcText .src-block").count()));

  /* ------------------------------------------------ 13. struttura: escludi e rimetti */
  const docBefore = await fetch(BASE + "api/document").then(r => r.json());
  const target = docBefore.document.blocks.find(b => b.kind === "text" && b.words > 5);
  ok("13. c’è un blocco di testo da provare", !!target, JSON.stringify(docBefore.document.blocks.map(b => b.id + ":" + b.kind)));
  await page.click("#structBtn");
  await page.waitForSelector("#shBody .blk [data-skip]");
  const skipCount = await page.locator("#shBody [data-skip]").count();
  const skipRows = await page.locator("#shBody .blk.skip").count();

  await page.click(`#shBody [data-skip="${target.id}"]`);
  await page.waitForSelector(`#shBody [data-text="${target.id}"]`);
  const rowSkip = await page.locator(`#shBody [data-text="${target.id}"]`)
    .evaluate(b => b.closest(".blk").innerText);
  ok("13. «Escludi» mette il blocco fuori dal testo",
    await page.locator(`#shBody .blk.skip [data-text="${target.id}"]`).count() === 1);
  ok("13. «Escludi» toglie una riga di testo",
    await page.locator("#shBody [data-skip]").count() === skipCount - 1,
    String(await page.locator("#shBody [data-skip]").count()));
  ok("13. la riga esclusa mostra ancora il testo", rowSkip.includes(target.text.slice(0, 30)), rowSkip);

  await page.click(`#shBody [data-text="${target.id}"]`);
  await page.waitForSelector(`#shBody [data-skip="${target.id}"]`);
  const rowText = await page.locator(`#shBody [data-skip="${target.id}"]`)
    .evaluate(b => b.closest(".blk").innerText);
  ok("13. «Rimetti» riporta il blocco nel testo",
    await page.locator("#shBody .blk.skip").count() === skipRows,
    String(await page.locator("#shBody .blk.skip").count()));
  ok("13. «Rimetti» rimette una riga di testo",
    await page.locator("#shBody [data-skip]").count() === skipCount,
    String(await page.locator("#shBody [data-skip]").count()));
  ok("13. la riga tornata mostra il testo", rowText.includes(target.text.slice(0, 30)), rowText);

  const docAfter = await fetch(BASE + "api/document").then(r => r.json());
  const back = docAfter.document.blocks.find(b => b.id === target.id);
  ok("13. il server tiene il blocco nel testo", back.kind === "text", back.kind);
  ok("13. il server tiene il testo originale", back.text === target.text, String(back.text).slice(0, 40));
  ok("13. il pannello Struttura resta aperto", await page.isVisible("#sheet .sheet-card"));

  ok("14. niente errori di pagina", pageErrors.length === 0, pageErrors.join(" | "));
} catch (e) {
  fail++;
  console.log("FAIL  eccezione: " + e.message);
} finally {
  clean();
}

console.log(`\n${pass}/${pass + fail} test superati`);
process.exit(fail ? 1 : 0);
