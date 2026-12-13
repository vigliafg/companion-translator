/**
 * Prova end-to-end su due capitoli interi: 101 e 106.
 *
 * Per ogni capitolo:
 *   - il testo è già tradotto e le proposte sono tutte in attesa (grigie)
 *   - il traduttore decide ogni proposta: accetta o rifiuta
 *   - il verde segna il testo accettato, il rosso quello rifiutato (non barrato)
 *   - a fine decisioni il capitolo è «Pronto» e si chiude la revisione
 * Poi, nella vista Bozze, i due capitoli si approvano e il contatore arriva a 2/2.
 *
 * Lavora su una copia di `server/`, `web/` e `data/` in una cartella temporanea,
 * con lo stato pulito di `test/fixtures/two-chapters-state.json`: il libro vero
 * non viene toccato e non si fanno chiamate all'AI.
 *
 * Prima:  npm install
 * Poi:    npm run test:e2e:due-capitoli
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";
import { chromium } from "playwright-core";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "ct-e2e-due-capitoli-"));
const PORT = Number(process.env.E2E_PORT || 8801);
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

const fixture = JSON.parse(fs.readFileSync(path.join(ROOT, "test/fixtures/two-chapters-state.json"), "utf8"));
for (const p of Object.values(fixture.paragraphs)) {
  p.handed = false;
  p.approved = false;
  p.manual = false;
  p.history = [];
  p.future = [];
  p.chat = [];
  p.notes = [];
  for (const e of p.edits || []) e.st = "pend";
}
for (const rec of Object.values(fixture.chapters)) {
  rec.chat = [];
  rec.history = [];
  rec.future = [];
}
fs.writeFileSync(path.join(TMP, "data", "state.json"), JSON.stringify(fixture, null, 1));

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
const para = id => fetch(`${BASE}api/paragraphs/${id}`).then(r => r.json()).then(d => d.paragraph);

async function waitFor(fn, ms = 8000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    if (await fn()) return true;
    await new Promise(r => setTimeout(r, 120));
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

  const block = pid => `#apList .ap-block[data-apid="${pid}"]`;
  const pill = () => page.textContent("#chPill").then(t => t.trim());

  /* Una proposta alla volta: passaggio del mouse, poi accetta o rifiuta. */
  async function decide(pid, editId, action) {
    const sel = `${block(pid)} .w.pend[data-ids*="${editId}"]`;
    await page.locator(sel).first().hover();
    await page.waitForSelector(`#pop [data-${action === "accept" ? "acc" : "rej"}="${editId}"]`);
    await page.click(`#pop [data-${action === "accept" ? "acc" : "rej"}="${editId}"]`);
    await page.waitForTimeout(500);
  }

  /* Cambia una decisione già presa: verde→rifiutata, rosso→approvata,
   *  verde o rosso→in attesa. Nessun ricaricamento della pagina. */
  async function changeDecision(pid, editId, cls, action) {
    await page.locator(`${block(pid)} .w.${cls}`).first().hover();
    const attr = action === "accept" ? "acc" : action === "reject" ? "rej" : "undecide";
    await page.waitForSelector(`#pop [data-${attr}="${editId}"]`);
    await page.click(`#pop [data-${attr}="${editId}"]`);
    await page.waitForTimeout(500);
  }

  const colors = pid => page.$$eval(`${block(pid)} .w`, els => els
    .map(el => ({ t: el.textContent, cls: el.className }))
    .filter(x => /(^|\s)(pend|acc|rej)(\s|$)/.test(x.cls)));

  /* Ogni parte colorata apre la finestra con i tre bottoni. */
  async function popupForEveryColor(scope, label) {
    const spans = await page.$$(`${scope} .w`);
    const bad = [];
    for (const el of spans) {
      await el.evaluate(node => node.dispatchEvent(new MouseEvent("mouseover", { bubbles: true })));
      const three = await page.waitForFunction(() => {
        const pop = document.querySelector("#pop.on");
        return !!(pop && pop.querySelector("[data-undecide]")
          && pop.querySelector("[data-rej]") && pop.querySelector("[data-acc]"));
      }, null, { timeout: 3000 }).then(() => true).catch(() => false);
      if (!three) bad.push(await el.getAttribute("class"));
    }
    ok(label, spans.length > 0 && bad.length === 0,
      `${spans.length} parti colorate · senza finestra: ${bad.join(", ") || "nessuna"}`);
    return spans.length;
  }

  await page.goto(BASE, { waitUntil: "networkidle" });
  await page.waitForTimeout(300);

  /* ============================================ capitolo 101, intero */

  await page.click('#tree .unit-h[data-unit="101"]');
  await page.waitForSelector(`${block(1)} .w.pend`);
  ok("101. il capitolo è in revisione", (await pill()) === "In revisione", await pill());
  ok("101. mostra i suoi due paragrafi", await page.locator("#apList .ap-block").count() === 2,
    String(await page.locator("#apList .ap-block").count()));
  const v101 = await chapter(101);
  ok("101. parte con due proposte in attesa", v101.open === 2, String(v101.open));
  ok("101. due parti grigie sulla pagina",
    (await colors(1)).concat(await colors(2)).filter(c => /\bpend\b/.test(c.cls)).length === 2,
    JSON.stringify([...(await colors(1)), ...(await colors(2))]));
  ok("101. ogni grigio apre la finestra con i tre bottoni",
    await popupForEveryColor("#apList", "101. tutti i grigi hanno la finestra") === 2);
  await page.locator(`${block(1)} .w.pend`).first().hover();
  await page.waitForSelector("#pop.on [data-acc]");
  ok("101. sul grigio «Approva» è attivo",
    await page.$eval('#pop [data-acc]', b => !b.disabled));
  ok("101. sul grigio «In attesa» è spento",
    await page.$eval('#pop [data-undecide]', b => b.disabled));

  /* paragrafo 1: accetta */
  const e1 = (await para(1)).edits.find(e => e.st === "pend");
  await decide(1, e1.id, "accept");
  const p1 = await para(1);
  ok("101. dopo «Accetta» il paragrafo 1 non ha più proposte aperte", p1.open === 0, String(p1.open));
  ok("101. il testo accettato è verde", p1.segs.some(s => s.st === "acc" && s.t === e1.to),
    JSON.stringify(p1.segs.map(s => s.t + ":" + (s.st || "-"))));
  ok("101. il verde si vede sulla pagina",
    (await colors(1)).some(c => /\bacc\b/.test(c.cls) && c.t.includes(e1.to)),
    JSON.stringify(await colors(1)));

  /* paragrafo 2: rifiuta */
  const e2 = (await para(2)).edits.find(e => e.st === "pend");
  await decide(2, e2.id, "reject");
  const p2 = await para(2);
  ok("101. il paragrafo 2 ha deciso la proposta", p2.open === 0, String(p2.open));
  ok("101. il testo rifiutato resta intatto", p2.text.includes(e2.from), p2.text.slice(0, 80));
  ok("101. la parte rifiutata è rossa", p2.segs.some(s => s.st === "rej" && s.t === e2.from),
    JSON.stringify(p2.segs.map(s => s.t + ":" + (s.st || "-"))));
  const deco = await page.$eval(`${block(2)} .w.rej`, el => getComputedStyle(el).textDecorationLine);
  ok("101. il rosso non è barrato", deco === "none", deco);
  ok("101. verde e rosso aprono la finestra con i tre bottoni",
    await popupForEveryColor("#apList", "101. verdi e rossi hanno la finestra") === 2);
  await page.locator(`${block(1)} .w.acc`).first().hover();
  await page.waitForSelector("#pop.on [data-rej]");
  ok("101. sul verde «Rifiuta» è attivo",
    await page.$eval('#pop [data-rej]', b => !b.disabled));
  ok("101. sul verde «Approva» è spento",
    await page.$eval('#pop [data-acc]', b => b.disabled));
  await page.locator(`${block(2)} .w.rej`).first().hover();
  await page.waitForSelector("#pop.on [data-acc]");
  ok("101. sul rosso «Approva» è attivo",
    await page.$eval('#pop [data-acc]', b => !b.disabled));
  ok("101. sul rosso «Rifiuta» è spento",
    await page.$eval('#pop [data-rej]', b => b.disabled));

  /* ------------------------- verde → rifiutata, senza ricaricare */
  await changeDecision(1, e1.id, "acc", "reject");
  const p1rej = await para(1);
  const e1rej = p1rej.edits.find(e => e.id === e1.id);
  ok("101. da verde a rifiutata: il server cambia subito", e1rej.st === "rej", e1rej.st);
  ok("101. da verde a rifiutata: il testo torna quello di prima",
    p1rej.text.includes(e1.from) && !p1rej.text.includes(e1.to),
    p1rej.segs.map(s => s.t + ":" + (s.st || "-")).join(" | "));
  ok("101. da verde a rifiutata: la parte diventa rossa",
    p1rej.segs.some(s => s.st === "rej" && s.t === e1.from),
    JSON.stringify(p1rej.segs.map(s => s.t + ":" + (s.st || "-"))));
  ok("101. da verde a rifiutata: sulla pagina non resta il verde",
    (await colors(1)).some(c => /\brej\b/.test(c.cls) && c.t.includes(e1.from))
    && (await colors(1)).every(c => !/\bacc\b/.test(c.cls)),
    JSON.stringify(await colors(1)));

  /* ------------------------- rosso → approvata, senza ricaricare */
  await changeDecision(2, e2.id, "rej", "accept");
  const p2acc = await para(2);
  const e2acc = p2acc.edits.find(e => e.id === e2.id);
  ok("101. da rosso ad approvata: il server cambia subito", e2acc.st === "acc", e2acc.st);
  ok("101. da rosso ad approvata: il testo prende la proposta",
    p2acc.text.includes(e2.to) && !p2acc.text.includes(e2.from),
    p2acc.segs.map(s => s.t + ":" + (s.st || "-")).join(" | "));
  ok("101. da rosso ad approvata: la parte diventa verde",
    p2acc.segs.some(s => s.st === "acc" && s.t === e2.to),
    JSON.stringify(p2acc.segs.map(s => s.t + ":" + (s.st || "-"))));
  ok("101. da rosso ad approvata: sulla pagina non resta il rosso",
    (await colors(2)).some(c => /\bacc\b/.test(c.cls) && c.t.includes(e2.to))
    && (await colors(2)).every(c => !/\brej\b/.test(c.cls)),
    JSON.stringify(await colors(2)));

  /* ------------------------- ritorno a «in attesa», senza ricaricare */
  await changeDecision(2, e2.id, "acc", "undo");
  const p2pend = await para(2);
  ok("101. ritorno a in attesa: il server cambia subito",
    p2pend.edits.find(e => e.id === e2.id).st === "pend" && p2pend.open === 1,
    `st ${p2pend.edits.find(e => e.id === e2.id).st} · open ${p2pend.open}`);
  ok("101. ritorno a in attesa: il verde torna grigio",
    p2pend.segs.some(s => s.st === "pend" && s.t === e2.from)
    && (await colors(2)).some(c => /\bpend\b/.test(c.cls) && c.t.includes(e2.from)),
    JSON.stringify(p2pend.segs.map(s => s.t + ":" + (s.st || "-"))));
  ok("101. ritorno a in attesa: il capitolo torna «In revisione»",
    await page.waitForFunction(
      () => document.querySelector("#chPill")?.textContent.trim() === "In revisione", null, { timeout: 8000 }
    ).then(() => true).catch(() => false), await pill());

  /* Di nuovo rifiutata: si chiude la revisione. */
  await decide(2, e2.id, "reject");
  ok("101. di nuovo rifiutata, il capitolo torna «Pronto»",
    await waitFor(async () => (await chapter(101)).status === "pronto"));

  ok("101. a decisioni finite il capitolo è «Pronto»", await waitFor(async () => (await chapter(101)).status === "pronto"));
  ok("101. il piè lo dice", await page.waitForFunction(
    () => document.querySelector("#chPill")?.textContent.trim() === "Pronto", null, { timeout: 8000 }
  ).then(() => true).catch(() => false), await pill());

  /* chiusura della revisione */
  await page.click("#chClose");
  ok("101. «Chiudi la revisione» porta il capitolo nelle bozze",
    await waitFor(async () => (await chapter(101)).status === "handed"));

  /* ============================================ capitolo 106, intero */

  await page.click('#tree .unit-h[data-unit="106"]');
  await page.waitForSelector(`${block(3)} .w.pend`);
  ok("106. il capitolo è in revisione", (await pill()) === "In revisione", await pill());
  ok("106. mostra i suoi quattro paragrafi", await page.locator("#apList .ap-block").count() === 4,
    String(await page.locator("#apList .ap-block").count()));
  const v106 = await chapter(106);
  ok("106. parte con tre proposte in attesa", v106.open === 3, String(v106.open));

  /* paragrafo 3: rifiuta */
  const e3 = (await para(3)).edits.find(e => e.st === "pend");
  await decide(3, e3.id, "reject");
  const p3 = await para(3);
  ok("106. la parte rifiutata del paragrafo 3 è rossa", p3.segs.some(s => s.st === "rej" && s.t === e3.from),
    JSON.stringify(p3.segs.map(s => s.t + ":" + (s.st || "-"))));
  ok("106. il testo rifiutato del paragrafo 3 resta intatto", p3.text.includes(e3.from));

  /* paragrafo 4: accetta */
  const e4 = (await para(4)).edits.find(e => e.st === "pend");
  await decide(4, e4.id, "accept");
  const p4 = await para(4);
  ok("106. il testo accettato del paragrafo 4 è verde", p4.segs.some(s => s.st === "acc" && s.t === e4.to),
    JSON.stringify(p4.segs.map(s => s.t + ":" + (s.st || "-"))));

  /* paragrafo 6: accetta */
  const e6 = (await para(6)).edits.find(e => e.st === "pend");
  await decide(6, e6.id, "accept");
  const p6 = await para(6);
  ok("106. il testo accettato del paragrafo 6 è verde", p6.segs.some(s => s.st === "acc" && s.t === e6.to),
    JSON.stringify(p6.segs.map(s => s.t + ":" + (s.st || "-"))));

  ok("106. a decisioni finite il capitolo è «Pronto»", await waitFor(async () => (await chapter(106)).status === "pronto"));
  ok("106. non restano parti grigie",
    (await colors(3)).concat(await colors(4), await colors(5), await colors(6)).every(c => !/\bpend\b/.test(c.cls)),
    JSON.stringify([...(await colors(3)), ...(await colors(4)), ...(await colors(5)), ...(await colors(6))]));
  ok("106. verdi e rossi aprono la finestra con i tre bottoni",
    await popupForEveryColor("#apList", "106. verdi e rossi hanno la finestra") === 3);

  await page.click("#chClose");
  ok("106. «Chiudi la revisione» porta il capitolo nelle bozze",
    await waitFor(async () => (await chapter(106)).status === "handed"));

  /* ============================================ Bozze: approvazione dei due */

  await page.click('[data-mode="bozze"]');
  await page.waitForTimeout(600);
  ok("Bozze. i quattro capitoli del libro sono in sequenza",
    await page.locator("#draftsBody .draft-ch").count() === 4,
    String(await page.locator("#draftsBody .draft-ch").count()));
  ok("Bozze. solo i due capitoli lavorati hanno il testo",
    await page.locator("#draftsBody .draft-ch .draft-p").count() === 6,
    String(await page.locator("#draftsBody .draft-ch .draft-p").count()));
  ok("Bozze. il contatore parte da 0/4 approvati", (await page.textContent("#drMeta")).startsWith("0/4"),
    await page.textContent("#drMeta"));
  const draftSpans = await page.$$eval("#draftsBody .w", els => els.map(el => el.className));
  ok("Bozze. solo parti verdi e rosse, nessun grigio",
    draftSpans.length === 5 && draftSpans.every(c => /\b(acc|rej)\b/.test(c) && !/\bpend\b/.test(c)),
    JSON.stringify(draftSpans));
  ok("Bozze. ogni parte colorata apre la finestra con i tre bottoni",
    await popupForEveryColor("#draftsBody", "Bozze. verdi e rossi hanno la finestra") === 5);
  await page.waitForSelector("#pop.on [data-acc]");
  const draftBtns = await page.$$eval("#pop .pr button", bs =>
    ({ n: bs.length, off: bs.every(b => b.disabled) }));
  ok("Bozze. la finestra mostra i tre bottoni, spenti", draftBtns.n >= 3 && draftBtns.off,
    JSON.stringify(draftBtns));

  await page.click('[data-dr-ok="101"]');
  ok("Bozze. approvo il capitolo 101",
    await waitFor(async () => (await chapter(101)).status === "approved"));
  await page.waitForTimeout(400);
  ok("Bozze. il contatore arriva a 1/4", (await page.textContent("#drMeta")).startsWith("1/4"),
    await page.textContent("#drMeta"));

  await page.click('[data-dr-ok="106"]');
  ok("Bozze. approvo il capitolo 106",
    await waitFor(async () => (await chapter(106)).status === "approved"));
  await page.waitForTimeout(400);
  ok("Bozze. il contatore arriva a 2/4", (await page.textContent("#drMeta")).startsWith("2/4"),
    await page.textContent("#drMeta"));

  const done101 = await chapter(101);
  const done106 = await chapter(106);
  ok("Bozze. tutti i paragrafi dei due capitoli sono approvati",
    done101.paragraphs.every(p => p.approved) && done106.paragraphs.every(p => p.approved));
  ok("Bozze. nessuna proposta resta in attesa",
    done101.open === 0 && done106.open === 0, `${done101.open}/${done106.open}`);

  /* -------------------------------------------------- niente errori */
  ok("nessun errore di pagina", pageErrors.length === 0, pageErrors.join(" | "));
} catch (e) {
  fail++;
  console.log("FAIL  eccezione: " + e.message);
} finally {
  clean();
}

console.log(`\n${pass}/${pass + fail} test superati`);
process.exit(fail ? 1 : 0);
