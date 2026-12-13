"use strict";

const $ = (s, r = document) => r.querySelector(s);
const esc = s => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const STATUS = { empty: "Vuoto", parziale: "Parziale", revisione: "In revisione", pronto: "Pronto", handed: "Nelle bozze", approved: "Approvato" };
const PILL = { empty: "todo", parziale: "warn", revisione: "draft", pronto: "ready", handed: "handed", approved: "approved" };
const KIND = { letterale: "letterale", idiomatico: "idiomatico", voce: "voce" };
const LABEL = { pend: "aperta", acc: "accettata", rej: "rifiutata", sup: "superata" };

let P = null;
let CH = null;
let DR = null;
let MODE = "lavoro";
let QUOTE = null;
let busy = false;
const closed = new Set();
const PARA = new Map();

async function api(path, body) {
  const opts = body === undefined
    ? {}
    : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) };
  const r = await fetch(path, opts);
  const d = await r.json().catch(() => ({}));
  if (!r.ok) {
    const err = new Error(d.error || "Errore del server.");
    err.status = r.status;
    err.code = d.code || null;
    throw err;
  }
  return d;
}

function toast(msg) {
  const t = document.createElement("div");
  t.className = "toast";
  t.textContent = msg;
  $("#toasts").appendChild(t);
  setTimeout(() => t.remove(), 3200);
}

/* --------------------------------------------------------------- avvio */

function flatUnits() {
  const out = [];
  const walk = n => { out.push(n); (n.subs || []).forEach(walk); };
  (P && P.chapters ? P.chapters : []).forEach(walk);
  return out;
}

function firstUnitId(units) {
  const u = (units || flatUnits()).find(x => x.total > 0) || (units || flatUnits())[0];
  return u ? u.id : null;
}

function bookStarted() {
  const p = P && P.chaptersProgress ? P.chaptersProgress : {};
  return (p.working || 0) + (p.handed || 0) + (p.approved || 0) > 0;
}

async function boot() {
  try {
    P = await api("/api/project");
    MODE = location.hash.startsWith("#/bozze") ? "bozze" : "lavoro";
    renderTop();
    renderModes();
    renderTree();
    const units = flatUnits();
    const saved = Number(localStorage.getItem("ct.unit"));
    const id = units.some(u => Number(u.id) === saved) ? saved : firstUnitId(units);
    if (id !== null) await openUnit(id);
    else {
      renderCenter();
      toast("Nessun capitolo. Apri «Struttura» e importa un testo.");
    }
    loadMem(true).then(renderMem, e => toast(e.message));
    if (MODE === "bozze") await showDrafts();
  } catch (e) {
    toast(e.message);
  }
}

async function refreshProject() {
  P = await api("/api/project");
  renderTop();
  renderTree();
}

async function openUnit(id) {
  closePop();
  try {
    CH = await api(`/api/chapters/${id}`);
  } catch (e) {
    toast(e.message);
    return;
  }
  try { localStorage.setItem("ct.unit", String(id)); } catch { /* memoria del browser non disponibile */ }
  renderAll();
  if (MODE === "lavoro") maybeAutoTranslate();
}

function renderAll() {
  renderTop();
  renderTree();
  renderCenter();
  renderSide();
  renderDock();
}

/* Il prossimo capitolo in ordine, se il libro è già iniziato, si traduce da solo. */
async function maybeAutoTranslate() {
  if (!CH || CH.status !== "empty" || !bookStarted() || busy) return;
  const next = flatUnits().find(u => u.status === "empty");
  if (!next || Number(next.id) !== Number(CH.id)) return;
  await translateChapter();
}

/* ------------------------------------------------------------- testata */

function renderTop() {
  if (!P) return;
  $("#docTitle").textContent = P.title;
  $("#langs").innerHTML = `<b>${esc(P.from)}</b> → <b>${esc(P.to)}</b>`;
  $("#prov").textContent = P.provider === "stub" ? "demo" : (P.provider || "");
  const cp = P.chaptersProgress || { approved: 0, total: 0 };
  $("#progTxt").innerHTML = `<b>${cp.approved}</b>/${cp.total} ✓`;
  $("#progFill").style.width = cp.total ? `${(cp.approved / cp.total) * 100}%` : "0%";
  $("#railN").textContent = `${cp.approved}/${cp.total}`;
  document.querySelectorAll("[data-mode]").forEach(b =>
    b.setAttribute("aria-pressed", String(b.dataset.mode === MODE)));
}

function renderModes() {
  const bozze = MODE === "bozze";
  $("#center").classList.toggle("bozze", bozze);
  $("#srcPanel").hidden = bozze;
  $("#apPanel").hidden = bozze;
  $("#draftsPanel").hidden = !bozze;
  $("#tree").hidden = bozze;
  $("#draftIndex").hidden = !bozze;
  $("#workspace").classList.toggle("drafts", bozze);
  document.querySelectorAll("[data-mode]").forEach(b =>
    b.setAttribute("aria-pressed", String(b.dataset.mode === MODE)));
}

async function setMode(mode) {
  if (mode === MODE) return;
  MODE = mode;
  renderModes();
  if (MODE === "bozze") {
    await showDrafts();
  } else {
    renderTree();
    renderCenter();
    renderSide();
    renderDock();
  }
  renderTop();
}

/* ---------------------------------------------------------------- albero */

function unitRow(n, depth) {
  const open = !closed.has(String(n.id));
  const on = CH && Number(CH.id) === Number(n.id);
  const label = n.titleIt || n.title;
  return `<div class="unit d${depth}${on ? " on" : ""}">
    <button class="unit-h" data-unit="${n.id}" aria-current="${on}" title="${esc(n.title)}">
      <span class="car" data-toggle-unit="${n.id}">${n.total ? (open ? "▾" : "▸") : ""}</span>
      <span class="nm">${esc(label)}</span>
      <span class="c">${n.approved}/${n.total}</span>
      <i class="dot ${n.status}"></i>
    </button>
    <div class="kids" ${open ? "" : "hidden"}>${(n.subs || []).map(s => unitRow(s, depth + 1)).join("")}</div>
  </div>`;
}

function renderTree() {
  if (!P) return;
  const tree = $("#tree");
  const top = tree.scrollTop;
  tree.innerHTML = (P.chapters || []).map(c => unitRow(c, 0)).join("")
    || `<div class="tree-empty">Nessun capitolo. Apri «Struttura» e importa un testo.</div>`;
  tree.scrollTop = top;
}

/* ------------------------------------------------------- pannello originale */

function renderSource() {
  const el = $("#srcText");
  if (!CH) {
    el.innerHTML = `<div class="tree-empty">Nessun capitolo scelto.</div>`;
    return;
  }
  el.innerHTML = CH.paragraphs.map(p => `<div class="src-block" data-srcpid="${p.id}">
      <span class="sb-n">${String(p.id).padStart(2, "0")}</span>
      <div class="sb-body">${String(p.source || "").split("\n").map(t => `<p>${esc(t)}</p>`).join("")}</div>
    </div>`).join("") || `<div class="tree-empty">Questo capitolo non ha paragrafi.</div>`;
  $("#srcMeta").textContent = `${CH.paragraphs.length} ${CH.paragraphs.length === 1 ? "paragrafo" : "paragrafi"} · ${CH.words} parole`;
  $("#srcWhere").textContent = CH.titleIt || "";
}

/* ------------------------------------------------------ pannello traduzione */

/* Colori: grigio = proposta in attesa, verde = proposta accettata,
 *  rosso = proposta rifiutata. */
function segsHtml(v, draft = false) {
  return v.segs.map(s => {
    if (!s.src && !s.pend && !s.st) return esc(s.t);
    // Nelle Bozze restano solo le due decisioni: verde e rosso.
    if (draft && s.st !== "acc" && s.st !== "rej") return esc(s.t);
    const cls = ["w", s.src ? ((P.helpers[s.src] || P.helpers.ai).cls) : P.helpers.ai.cls];
    if (s.st === "pend") cls.push("pend");
    else if (s.st === "acc") cls.push("acc");
    else if (s.st === "rej") cls.push("rej");
    let attr = "";
    if (s.ids && s.ids.length) attr = ` data-ids="${s.ids.join(",")}"`;
    else if (s.rids && s.rids.length) attr = ` data-rids="${s.rids.join(",")}"`;
    else if (s.editId) attr = ` data-eid="${s.editId}"`;
    // Parte colorata da una scelta già assorbita: non ha più una proposta,
    //  ma resta cliccabile e mostra la finestra.
    else attr = ` data-sig="1"`;
    return `<span class="${cls.join(" ")}"${attr}>${esc(s.t)}</span>`;
  }).join("");
}

function paraBlock(p, ph) {
  return `<div class="ap-block" data-apid="${p.id}">
    <div class="ap-h"><span class="ap-n">${String(p.id).padStart(2, "0")}</span>
      <span class="meta">${p.words} ${p.words === 1 ? "parola" : "parole"}</span>
      ${p.open ? `<span class="tag">${p.open} ${p.open === 1 ? "proposta" : "proposte"}</span>` : ""}</div>
    <div class="ap-text" contenteditable="true" spellcheck="false" data-pid="${p.id}" data-ph="${esc(ph)}">${p.text ? segsHtml(p) : ""}</div>
  </div>`;
}

function renderTranslations() {
  const list = $("#apList");
  if (!CH) { list.innerHTML = ""; return; }
  PARA.clear();
  CH.paragraphs.forEach(p => PARA.set(p.id, p));
  const ph = busy ? "L'aiutante sta traducendo…" : "Nessun testo. Scrivi qui, oppure traduci il capitolo.";
  const title = CH.titleIt || CH.title;
  list.innerHTML = `<div class="ch-title" id="chTitle" contenteditable="true" spellcheck="false"
      data-ph="Titolo del capitolo">${esc(title)}</div>
    ${CH.status === "empty" && busy ? `<div class="ch-wait"><span class="dotp"></span>Traduco il capitolo (${CH.paragraphs.length} paragrafi)…</div>` : ""}
    ${CH.paragraphs.map(p => paraBlock(p, ph)).join("")}`;
  $("#apMeta").textContent = `${CH.counts.translated}/${CH.counts.paragraphs} paragrafi · ${CH.words} parole`;
  $("#apLabel").textContent = "Traduzione";
  const pill = $("#chPill");
  pill.textContent = STATUS[CH.status] || "Vuoto";
  pill.className = `pill ${PILL[CH.status] || "todo"}`;
}

function renderCenter() {
  renderSource();
  renderTranslations();
  renderFoot();
}

/* ---------------------------------------------------------- piè del capitolo */

function renderFoot() {
  const foot = $("#chFoot");
  if (!CH) { foot.innerHTML = ""; return; }
  const st = CH.status;
  const open = CH.open;
  const missing = CH.paragraphs.filter(p => !String(p.text || "").trim()).map(p => p.id);
  let note = "";
  let buttons = "";

  if (st === "empty") {
    note = busy ? "Traduco il capitolo…" : "Nessun testo. L’aiutante traduce quando lo chiedi.";
    buttons = `<button class="btn small primary" id="chGo" ${busy ? "disabled" : ""}>Traduci il capitolo</button>`;
  } else if (st === "parziale") {
    note = `Mancano i paragrafi ${missing.join(", ")}.`;
    buttons = `<button class="btn small primary" id="chRetry" ${busy ? "disabled" : ""}>Riprova i mancanti</button>
      <button class="btn small" id="chAgain" ${busy ? "disabled" : ""}>Traduci di nuovo</button>`;
  } else if (st === "revisione" || st === "pronto") {
    note = open
      ? `${open} ${open === 1 ? "proposta aperta" : "proposte aperte"} su ${CH.paragraphs.filter(p => p.open).length} ${CH.paragraphs.filter(p => p.open).length === 1 ? "paragrafo" : "paragrafi"}. Punta una parte colorata.`
      : "Nessuna proposta aperta.";
    const rejBtn = open ? `<button class="btn small" id="chRejAll">Rifiuta tutte</button>` : "";
    buttons = `${rejBtn}
      <button class="btn small" id="chAgain" ${busy ? "disabled" : ""}>Traduci di nuovo</button>
      <button class="btn small primary" id="chClose" ${open ? "disabled" : ""}
        title="${open ? "Prima decidi le proposte aperte" : "Il capitolo passa nelle bozze"}">Chiudi la revisione</button>`;
  } else if (st === "handed") {
    note = "Nelle bozze: l’approvazione finale si dà nella vista Bozze.";
    buttons = `<button class="btn small" id="chReopen">Riapri la revisione</button>`;
  } else if (st === "approved") {
    note = "Capitolo approvato.";
    buttons = `<button class="btn small" id="chReopen">Riapri la revisione</button>`;
  }

  const nextLink = open > 0 && (st === "revisione" || st === "pronto")
    ? ` <button class="linkbtn" id="chNext">Vai alla prossima →</button>`
    : "";
  const legend = (st === "revisione" || st === "pronto")
    ? `<div class="legend" id="chLegend">
        <span class="lg" style="--c:rgba(29,26,23,.35)" title="Proposta in attesa di una decisione"><i></i>Proposta in attesa</span>
        <span class="lg" style="--c:#aa3428" title="Proposta rifiutata: il testo resta quello di prima, mantenuto intatto"><i></i>Proposta rifiutata</span>
        <span class="lg" style="--c:#1f6e46" title="Proposta accettata: il testo è sostituito con quello della proposta"><i></i>Proposta accettata</span>
      </div>`
    : "";
  foot.innerHTML = `${legend}<div class="ch-note" id="chNote">${esc(note)}${nextLink}</div><div class="ch-acts">${buttons}</div>`;

  const on = (id, fn) => { const b = $(id); if (b) b.onclick = fn; };
  on("#chGo", () => translateChapter());
  on("#chRetry", () => translateChapter(missing));
  on("#chAgain", () => translateChapter());
  on("#chClose", () => chapterAct("handoff"));
  on("#chReopen", () => chapterAct("reopen"));
  on("#chRejAll", () => chapterAct("reject-all"));
  on("#chNext", () => goNextProposal());
}

async function chapterAct(what) {
  try {
    const d = await api(`/api/chapters/${CH.id}/${what}`, {});
    CH = d;
    await refreshProject();
    renderAll();
    if (MODE === "bozze") await showDrafts();
    toast(what === "handoff" ? "Capitolo nelle bozze."
      : what === "reopen" ? "Revisione riaperta."
        : `Proposte rifiutate: ${d.rejected}.`);
  } catch (e) {
    toast(e.message);
  }
}

function goNextProposal() {
  const block = [...document.querySelectorAll("#apList .ap-block")].find(b => b.querySelector(".w.pend"));
  if (!block) return;
  block.scrollIntoView({ block: "center", behavior: "smooth" });
  block.classList.add("flash");
  setTimeout(() => block.classList.remove("flash"), 1200);
}

async function translateChapter(ids) {
  if (!CH || busy) return;
  busy = true;
  renderTranslations();
  renderFoot();
  try {
    const d = await api(`/api/chapters/${CH.id}/translate`, ids ? { ids } : {});
    CH = d;
    await refreshProject();
    renderAll();
    if (d.missing && d.missing.length) toast(`Mancano i paragrafi ${d.missing.join(", ")}. Riprova.`);
    else toast(d.provider === "demo" ? "Traduzione demo pronta." : `Capitolo tradotto da ${d.provider}.`);
  } catch (e) {
    toast(e.message);
    try { CH = await api(`/api/chapters/${CH.id}`); } catch { /* il capitolo resta com'era */ }
  } finally {
    busy = false;
    renderCenter();
    renderSide();
    renderDock();
  }
}

/* ------------------------------------------------------- proposte nel testo */

function spanTarget(el) {
  const span = el.closest("[data-ids],[data-rids],[data-eid],[data-sig]");
  if (!span) return null;
  const ids = span.dataset.ids ? span.dataset.ids.split(",")
    : span.dataset.rids ? span.dataset.rids.split(",")
      : span.dataset.eid ? [span.dataset.eid]
        : [];
  const blk = span.closest("[data-apid]");
  const pid = blk ? Number(blk.dataset.apid) : null;
  return { span, ids, pid };
}

function openPop(ids, anchor, pid, readonly = false) {
  const view = PARA.get(Number(pid));
  if (!view) return;
  const edits = ids.map(id => (view.edits || []).find(e => e.id === id)).filter(Boolean);
  const pend = edits.filter(e => e.st === "pend");
  const pop = $("#pop");
  /* Ogni parte colorata risponde sempre con i tre bottoni. Lo stato attuale
   *  resta indicato dal tag e dal bottone spento. Nelle Bozze i bottoni sono
   *  spenti: per cambiare una decisione si riapre la revisione. */
  const acts = e => `<div class="pr">
    <button class="btn small" data-undecide="${e.id}" title="Rimetti la proposta in attesa" ${readonly || e.st === "pend" ? "disabled" : ""}>↶ In attesa</button>
    <button class="btn small" data-rej="${e.id}" ${readonly || e.st === "rej" ? "disabled" : ""}>✕ Rifiuta</button>
    <button class="btn small okb" data-acc="${e.id}" ${readonly || e.st === "acc" || e.warn ? "disabled" : ""}>✓ Approva</button>
  </div>`;
  const body = edits.length
    ? `<div class="pw">«${esc(edits[0].from)}»</div>
      ${edits.map(e => `<div class="prop">
      <div class="av" style="--c:${P.helpers[e.h].color}">${P.helpers[e.h].sign}</div>
      <div>
        <div class="pn">${esc(P.helpers[e.h].name)} <span class="tag">${KIND[e.kind] || "idiomatico"} · ${LABEL[e.st]}</span></div>
        <div class="pt">${esc(e.to)}</div>
        <div class="pw2">${esc(e.why || "")}</div>
        ${e.warn ? `<div class="warn">! ${esc(e.warn)}</div>` : ""}
        ${acts(e)}
      </div></div>`).join("")}
      <div class="pf">${readonly ? "Nelle bozze il testo si corregge a mano. Per decidere, riapri la revisione." : "Solo il tuo clic cambia il testo."}</div>`
    : `<div class="pw">«${esc(anchor.textContent || "")}»</div>
      <div class="prop"><div><div class="pw2">Questa modifica è già nel testo e non ha più una proposta da decidere.</div>
      <div class="pr">
        <button class="btn small" data-undecide="" disabled>↶ In attesa</button>
        <button class="btn small" data-rej="" disabled>✕ Rifiuta</button>
        <button class="btn small okb" data-acc="" disabled>✓ Approva</button>
      </div></div></div>
      <div class="pf">${readonly ? "Nelle bozze il testo si corregge a mano. Per decidere, riapri la revisione." : "Solo il tuo clic cambia il testo."}</div>`;
  pop.innerHTML = `<button class="px" aria-label="Chiudi">✕</button>
    <div class="ph"><i style="--c:${P.helpers.ai.color}"></i>${esc(P.helpers.ai.short)}
      <span class="tag">${edits.length ? (pend.length ? `${pend.length} ${pend.length === 1 ? "proposta" : "proposte"}` : LABEL[edits[0].st]) : "già accettata"}</span></div>
    ${body}`;

  pop.classList.add("on");
  const r = anchor.getBoundingClientRect();
  const w = Math.min(340, innerWidth - 20);
  pop.style.left = `${Math.max(8, Math.min(r.left, innerWidth - w - 8))}px`;
  const h = pop.offsetHeight;
  pop.style.top = `${r.bottom + 8 + h > innerHeight ? Math.max(8, r.top - h - 8) : r.bottom + 8}px`;

  pop.querySelector(".px").onclick = closePop;
  pop.querySelectorAll("[data-acc]").forEach(b => b.onclick = () => decideEdit(b.dataset.acc, "accept", pid));
  pop.querySelectorAll("[data-rej]").forEach(b => b.onclick = () => decideEdit(b.dataset.rej, "reject", pid));
  pop.querySelectorAll("[data-undecide]").forEach(b => b.onclick = () => { if (b.dataset.undecide) decideEdit(b.dataset.undecide, "undo", pid); });
}

/* La stessa finestra vale nelle Bozze, per le sole parti rosse e verdi. */
function hoverProposal(list, readonly) {
  list.addEventListener("mouseover", ev => {
    const t = spanTarget(ev.target);
    if (t) openPop(t.ids, t.span, t.pid, readonly);
  });
  list.addEventListener("click", ev => {
    const t = spanTarget(ev.target);
    if (t) { openPop(t.ids, t.span, t.pid, readonly); return; }
  });
  list.addEventListener("mouseout", ev => {
    if (!spanTarget(ev.target)) return;
    clearTimeout(hoverTimer);
    hoverTimer = setTimeout(() => {
      if (!$("#pop").matches(":hover")) closePop();
    }, 350);
  });
}

function closePop() {
  const pop = $("#pop");
  pop.classList.remove("on");
  pop.innerHTML = "";
}

async function decideEdit(editId, action, pid) {
  try {
    await api(`/api/paragraphs/${pid}/edits/${editId}`, { action });
  } catch (e) {
    toast(e.message);
    return;
  }
  closePop();
  try {
    CH = await api(`/api/chapters/${CH.id}`);
  } catch { /* la vista si aggiorna al prossimo giro */ }
  await refreshProject();
  renderAll();
  if (MODE === "bozze") await showDrafts();
  toast(action === "accept" ? "Scelta accettata."
    : action === "reject" ? "Proposta rifiutata."
      : "Decisione annullata: la proposta è di nuovo in attesa.");
}

/* -------------------------------------------------------- scrittura a mano */

let saveTimer = 0;
const confChg = new Set();

async function saveParagraph(el) {
  const pid = Number(el.dataset.pid);
  const p = PARA.get(pid);
  if (!p) return;
  const text = el.innerText.replace(/\n$/, "");
  el.classList.remove("saving");
  if (text === p.text) return;
  try {
    await api(`/api/paragraphs/${pid}/text`, { text });
    await afterEdit(pid);
  } catch (e) {
    toast(e.message);
  }
}

async function saveTitle(el) {
  if (!CH) return;
  const title = el.innerText.replace(/\n$/, "").trim();
  if (title === (CH.titleIt || CH.title)) return;
  try {
    CH = await api(`/api/chapters/${CH.id}/title`, { title });
    await refreshProject();
    renderTree();
    if (MODE === "bozze") await showDrafts();
  } catch (e) {
    toast(e.message);
  }
}

async function afterEdit(pid) {
  try { CH = await api(`/api/chapters/${CH.id}`); } catch { /* resta la vista vecchia */ }
  await refreshProject();
  if (MODE === "bozze") await showDrafts();
  else { renderTree(); renderTranslations(); renderFoot(); }
  renderDock();
  void pid;
}

/* ---------------------------------------------------------------- chat */

let MEM = null;
let chatBusy = false;
let editingRule = null;
const ruleSaved = new Set();
const SIDE_TABS = ["chat", "mem", "hist"];
let sideTab = "chat";

async function loadMem(force) {
  if (!MEM || force) MEM = await api("/api/memory");
  return MEM;
}

function showSideTab(tab) {
  sideTab = SIDE_TABS.includes(tab) ? tab : "chat";
  const side = $("#side");
  side.querySelectorAll("[data-side]").forEach(b =>
    b.setAttribute("aria-pressed", String(b.dataset.side === sideTab)));
  $("#sideChat").hidden = sideTab !== "chat";
  $("#sideMem").hidden = sideTab !== "mem";
  $("#sideLog").hidden = sideTab !== "hist";
  $(".side-body").scrollTop = 0;
  if (sideTab === "mem") renderMem();
  if (sideTab === "chat" && !$("#dockBody").childElementCount) renderDock();
}

function renderQuote() {
  const box = $("#quote");
  if (!QUOTE) { box.hidden = true; return; }
  box.hidden = false;
  $("#quoteText").textContent = `«${QUOTE.text}»`;
  const where = QUOTE.where === "source" ? "originale" : "traduzione";
  $("#quoteWhere").textContent = `${where} · paragrafo ${QUOTE.pid}`;
}

function renderDock() {
  const where = $("#dockWhere");
  where.textContent = CH ? `Capitolo ${CH.id}${CH.titleIt ? " · " + CH.titleIt : ""}` : "Nessun capitolo";
  const body = $("#dockBody");
  body.innerHTML = chatHtml(CH ? CH.chat || [] : [])
    + (chatBusy ? `<div class="dwait"><span class="dotp"></span>L’aiutante scrive…</div>` : "");
  const foot = $("#dockFoot");
  foot.innerHTML = `<textarea class="dock-in" id="chatIn" rows="2" placeholder="Chiedi una modifica o una spiegazione…"></textarea>
    <button class="btn primary" id="chatSend">Invia</button>`;
  const go = foot.querySelector("#chatSend");
  go.disabled = chatBusy || !CH;
  go.onclick = sendChat;
  foot.querySelector("#chatIn").addEventListener("keydown", ev => {
    if (ev.key === "Enter" && !ev.shiftKey) { ev.preventDefault(); sendChat(); }
  });
  body.scrollTop = body.scrollHeight;
  renderQuote();
}

function chatHtml(list) {
  if (!list.length) {
    return `<div class="dempty">Chiedi all’aiutante: risponde e, se serve, cambia il testo.<br>
      Seleziona una parte del capitolo e la citazione finisce qui sopra.<br>
      Un nome o un divieto per tutto il libro diventa una regola: la salvi con un clic.</div>`;
  }
  return list.map(m => m.role === "you"
    ? `<div class="msg you"><span class="mw">Tu</span><div class="mt">${esc(m.text)}</div></div>`
    : `<div class="msg ai"><span class="mw">Aiutante</span><div class="mt">${esc(m.text)}</div>
        ${(m.edits && m.edits.length) ? `<div class="mchg">
          <div class="mh">${m.undone ? "Testo cambiato · annullato" : "Ho cambiato il testo"}</div>
          ${m.edits.map(e => `<div class="me"><span class="tag">par. ${e.pid}</span> <span class="mf">${esc(e.from)}</span> → <b>${esc(e.to)}</b>${e.why ? `<span class="mwhy">${esc(e.why)}</span>` : ""}</div>`).join("")}
          ${m.undone ? "" : `<div class="mchg-a">
            ${confChg.has(m.id) ? `<span class="tag">confermato</span>`
    : `<button class="btn small primary" data-keep="${esc(m.id)}">✓ Va bene</button>`}
            <button class="btn small" data-undo="${esc(m.id)}">↺ Annulla</button>
          </div>`}
        </div>` : ""}
        ${m.rule ? `<div class="mrule">
          <div><b>Regola per il libro</b><div>${esc(m.rule.text)}</div>
          ${m.rule.avoid ? `<div class="ra">Da non usare: «${esc(m.rule.avoid)}»</div>` : ""}</div>
          ${ruleSaved.has(m.id) ? `<span class="tag">salvata</span>`
            : `<button class="btn small primary" data-saverule="${esc(m.id)}">✓ Salva in memoria</button>`}
        </div>` : ""}
      </div>`).join("");
}

async function sendChat() {
  const box = $("#chatIn");
  if (!box || chatBusy || !CH) return;
  const msg = box.value.trim();
  if (msg.length < 2) { toast("Scrivi un messaggio."); return; }
  chatBusy = true;
  CH.chat = [...(CH.chat || []), { id: `tmp-${Date.now()}`, role: "you", text: msg, edits: [] }];
  box.value = "";
  renderDock();
  const selection = QUOTE ? { text: QUOTE.text, pid: QUOTE.pid, where: QUOTE.where } : undefined;
  try {
    const d = await api(`/api/chapters/${CH.id}/chat`, { message: msg, selection });
    CH = d;
    QUOTE = null;
    await refreshProject();
    renderAll();
    if (MODE === "bozze") await showDrafts();
  } catch (e) {
    toast(e.message);
    try { CH = await api(`/api/chapters/${CH.id}`); } catch { /* resta la vista vecchia */ }
    renderAll();
  } finally {
    chatBusy = false;
    renderDock();
  }
}

async function undoChat(msgId) {
  try {
    CH = await api(`/api/chapters/${CH.id}/chat/${encodeURIComponent(msgId)}/undo`, {});
    await refreshProject();
    renderAll();
    if (MODE === "bozze") await showDrafts();
    toast("Testo riportato come prima.");
  } catch (e) {
    toast(e.message);
  }
}

/* ---------------------------------------------------- selezione → chat */

function selectionHere() {
  const sel = window.getSelection();
  if (!sel || sel.isCollapsed) return null;
  const text = sel.toString().replace(/\s+/g, " ").trim();
  if (text.length < 3) return null;
  const node = sel.anchorNode;
  if (!node) return null;
  const el = node.nodeType === 1 ? node : node.parentElement;
  if (!el) return null;
  const inSrc = $("#srcText").contains(el);
  const inAp = $("#apList").contains(el);
  const inDrafts = $("#draftsBody").contains(el);
  if (!inSrc && !inAp && !inDrafts) return null;
  const block = el.closest("[data-pid]") || el.closest("[data-srcpid]") || el.closest("[data-apid]");
  const pid = block ? Number(block.dataset.pid || block.dataset.srcpid || block.dataset.apid) : null;
  if (!pid) return null;
  return { text: text.slice(0, 400), pid, where: inSrc ? "source" : "translation" };
}

let PEND_SEL = null;

function clearNativeSelection() {
  const s = window.getSelection();
  if (s) s.removeAllRanges();
}

function hideSelBar() {
  PEND_SEL = null;
  const bar = $("#selbar");
  if (bar) bar.hidden = true;
}

/* Al rilascio del mouse la selezione non va subito in chat: compare una barra
 *  con due scelte. Così una selezione fatta per sbaglio non sporca il prompt. */
function takeSelection() {
  if (!CH) return;
  const s = selectionHere();
  if (!s) { hideSelBar(); return; }
  PEND_SEL = s;
  $("#sbText").textContent = `«${s.text}»`;
  $("#selbar").hidden = false;
}

function selectionToPrompt() {
  if (!PEND_SEL) return;
  QUOTE = PEND_SEL;
  hideSelBar();
  clearNativeSelection();
  showSideTab("chat");
  renderDock();
  const box = $("#chatIn");
  if (box) box.focus();
}

/* --------------------------------------------------------------- bozze */

let lastDraftFocus = null;

async function showDrafts() {
  try {
    DR = await api("/api/drafts");
  } catch (e) {
    toast(e.message);
    return;
  }
  PARA.clear();
  DR.chapters.forEach(c => (c.paragraphs || []).forEach(p => PARA.set(p.id, p)));
  const focus = CH ? Number(CH.id) : null;
  renderDrafts();
  if (focus !== lastDraftFocus) {
    lastDraftFocus = focus;
    const sec = focus ? $(`#draft-${focus}`) : null;
    if (sec) {
      sec.scrollIntoView({ block: "start" });
      updateDraftFoot();
    }
  }
}

function draftPara(p) {
  return `<div class="draft-p" data-pid="${p.id}" data-apid="${p.id}">
    <div class="ap-text" contenteditable="true" spellcheck="false" data-pid="${p.id}" data-ph="Nessun testo.">${p.text ? segsHtml(p, true) : ""}</div>
    <button class="en" data-en="${p.id}" title="Mostra l’originale inglese">EN</button>
    <div class="draft-en" id="en-${p.id}" hidden>${esc(p.source)}</div>
  </div>`;
}

function draftSection(c) {
  const has = (c.paragraphs || []).length > 0;
  return `<section class="draft-ch" data-ch="${c.id}" id="draft-${c.id}">
    <div class="draft-h">
      <span class="dh-t">${esc(c.titleIt || c.title)}</span>
      <span class="pill ${PILL[c.status] || "todo"}">${STATUS[c.status] || ""}</span>
      <span class="meta">${c.counts.approved}/${c.counts.paragraphs} ✓</span>
    </div>
    ${has ? c.paragraphs.map(draftPara).join("") : `<div class="draft-empty">Non ancora consegnato. Chiudi la revisione nella vista Lavoro.</div>`}
    <div class="draft-acts">
      ${c.status === "handed" ? `<button class="btn small primary" data-dr-ok="${c.id}">Approva il capitolo</button>` : ""}
      ${c.status === "handed" || c.status === "approved" ? `<button class="btn small" data-dr-reopen="${c.id}">Riapri la revisione</button>` : ""}
      <span class="meta">${c.status === "approved" ? "Approvato" : has ? "Nelle bozze" : "Da consegnare"}</span>
    </div>
  </section>`;
}

function renderDrafts() {
  if (!DR) return;
  $("#drMeta").textContent = `${DR.progress.approved}/${DR.progress.total} approvati`;
  $("#drWhere").textContent = `${DR.progress.handed} nelle bozze · ${DR.progress.working} in revisione`;
  $("#draftList").innerHTML = DR.chapters.map(c => `<button class="dr-row" data-drjump="${c.id}" aria-current="${CH && Number(CH.id) === Number(c.id)}">
      <span class="dr-n">${c.status === "approved" ? "✓" : c.status === "handed" ? "●" : "○"}</span>
      <span class="dr-t">${esc(c.titleIt || c.title)}</span>
    </button>`).join("");
  $("#draftsBody").innerHTML = DR.chapters.length
    ? DR.chapters.map(draftSection).join("")
    : `<div class="tree-empty">Nessun capitolo nel libro.</div>`;
  $("#draftFoot").innerHTML = `<div class="meta">${DR.progress.approved}/${DR.progress.total} approvati</div>
    <button class="btn small" id="drFirst">Vai al primo da approvare</button>`;
  $("#drFirst").onclick = jumpFirstUnapproved;
  updateDraftFoot();
  renderSide();
  renderDock();
}

function currentDraftChapter() {
  const box = $("#draftsBody");
  const secs = [...box.querySelectorAll(".draft-ch")];
  if (!secs.length) return null;
  const top = box.getBoundingClientRect().top;
  let cur = secs[0];
  for (const s of secs) if (s.getBoundingClientRect().top - top <= 60) cur = s;
  return cur ? Number(cur.dataset.ch) : null;
}

function updateDraftFoot() {
  const id = currentDraftChapter();
  const c = DR && DR.chapters.find(x => Number(x.id) === id);
  const foot = $("#drFoot");
  if (!c) { foot.innerHTML = ""; return; }
  foot.innerHTML = `<div class="ch-note">Capitolo ${c.id} · ${esc(c.titleIt || c.title)}</div>
    <div class="ch-acts">
      <button class="btn small" id="drPrev">Indietro</button>
      <button class="btn small" id="drNext">Successivo</button>
      ${c.status === "handed" ? `<button class="btn small primary" id="drOk">Approva il capitolo</button>` : ""}
      ${c.status === "handed" || c.status === "approved" ? `<button class="btn small" id="drReopen">Riapri la revisione</button>` : ""}
    </div>`;
  const jump = dir => {
    const i = DR.chapters.findIndex(x => Number(x.id) === Number(c.id));
    const next = DR.chapters[Math.max(0, Math.min(DR.chapters.length - 1, i + dir))];
    if (next) jumpToDraft(next.id);
  };
  if ($("#drPrev")) $("#drPrev").onclick = () => jump(-1);
  if ($("#drNext")) $("#drNext").onclick = () => jump(1);
  if ($("#drOk")) $("#drOk").onclick = () => draftAct(c.id, "approve");
  if ($("#drReopen")) $("#drReopen").onclick = () => draftAct(c.id, "reopen");
}

function jumpToDraft(id) {
  const sec = $(`#draft-${id}`);
  if (!sec) return;
  sec.scrollIntoView({ block: "start", behavior: "smooth" });
  focusChapter(id);
}

function jumpFirstUnapproved() {
  if (!DR) return;
  const target = DR.chapters.find(c => c.status === "handed")
    || DR.chapters.find(c => c.status !== "approved" && (c.paragraphs || []).length);
  if (target) jumpToDraft(target.id);
}

async function focusChapter(id) {
  if (CH && Number(CH.id) === Number(id)) return;
  try {
    CH = await api(`/api/chapters/${id}`);
    renderDock();
  } catch { /* resta il capitolo di prima */ }
}

async function draftAct(id, what) {
  try {
    await api(`/api/chapters/${id}/${what}`, {});
    await refreshProject();
    await showDrafts();
    if (CH && Number(CH.id) === Number(id)) { try { CH = await api(`/api/chapters/${id}`); } catch { /* niente */ } }
    renderTop();
    toast(what === "approve" ? "Capitolo approvato." : "Revisione riaperta.");
  } catch (e) {
    toast(e.message);
  }
}

/* -------------------------------------------------------- memoria del libro */

function ruleHtml(r) {
  if (editingRule && editingRule.id === r.id) {
    return `<div class="mrule i">
      <textarea class="ta" id="erText" rows="2">${esc(editingRule.text)}</textarea>
      <input class="inp" id="erAvoid" value="${esc(editingRule.avoid)}" placeholder="Parola da non usare (facoltativa)">
      <div class="rr"><button class="btn small primary" data-saveruleedit="${esc(r.id)}">Salva</button>
        <button class="btn small" data-cancelrule="1">Annulla</button></div></div>`;
  }
  return `<div class="mrule i">
    <div class="rt">${esc(r.text)}</div>
    ${r.avoid ? `<div class="ra">Da non usare: «${esc(r.avoid)}»</div>` : ""}
    <div class="rr"><button class="btn small" data-editrule="${esc(r.id)}">Modifica</button>
      <button class="btn small" data-delrule="${esc(r.id)}">Elimina</button></div></div>`;
}

function memHtml() {
  const rules = (MEM && MEM.rules) || [];
  return `<div class="sec">
    <div class="sec-h"><span>Memoria del libro</span>
      <span class="sec-n">${rules.length ? `${rules.length} ${rules.length === 1 ? "regola" : "regole"}` : "nessuna regola"}</span></div>
    <div class="mnote">Le regole valgono per tutto il libro: l’aiutante le legge a ogni capitolo e a ogni risposta in chat.</div>
    <div class="mlist">${rules.length ? rules.map(ruleHtml).join("") : `<div class="dempty">Nessuna regola.</div>`}</div>
    ${(MEM.trash && MEM.trash.length) ? `<div class="mtrash">
      <div class="sh-lbl">Regole eliminate</div>
      ${MEM.trash.slice().reverse().map(t => `<div class="mrule i">
        <div class="rt">${esc(t.text)}</div>
        <div class="rr"><button class="btn small" data-restorerule="${esc(t.id)}">↶ Ripristina</button></div>
      </div>`).join("")}
    </div>` : ""}
    <div class="mform">
      <div class="sh-lbl">Nuova regola</div>
      <textarea class="ta" id="newRule" rows="2" placeholder="Esempio: chiama il cappellaio solo «Cappellaio», mai «Cappellaio Matto»."></textarea>
      <input class="inp" id="newAvoid" placeholder="Parola da non usare (facoltativa)">
      <div class="sh-row"><button class="btn primary" id="addRule">Aggiungi</button></div>
    </div>
  </div>`;
}

function renderMem() {
  const box = $("#sideMem");
  if (!box) return;
  box.innerHTML = memHtml();
  box.querySelectorAll("[data-editrule]").forEach(b => b.onclick = () => {
    const r = ((MEM && MEM.rules) || []).find(x => x.id === b.dataset.editrule);
    if (!r) return;
    editingRule = { id: r.id, text: r.text, avoid: r.avoid || "" };
    renderMem();
    const t = $("#erText");
    if (t) t.focus();
  });
  box.querySelectorAll("[data-cancelrule]").forEach(b => b.onclick = () => {
    editingRule = null;
    renderMem();
  });
  box.querySelectorAll("[data-saveruleedit]").forEach(b =>
    b.onclick = () => saveRuleEdit(b.dataset.saveruleedit));
  box.querySelectorAll("[data-delrule]").forEach(b =>
    b.onclick = () => deleteRule(b.dataset.delrule));
  box.querySelectorAll("[data-restorerule]").forEach(b => b.onclick = () => restoreRule(b.dataset.restorerule));
  const add = box.querySelector("#addRule");
  if (add) add.onclick = addRule;
}

async function afterMemChange() {
  try { await refreshProject(); } catch { /* niente */ }
  if (CH) { try { CH = await api(`/api/chapters/${CH.id}`); } catch { /* niente */ } }
  if (MODE === "bozze") await showDrafts();
  renderDock();
}

async function restoreRule(id) {
  try {
    MEM = await api(`/api/memory/rules/${encodeURIComponent(id)}/restore`, {});
    renderMem();
    toast("Regola rimessa in memoria.");
    await afterMemChange();
  } catch (e) { toast(e.message); }
}

async function saveRuleFromChat(msgId) {
  const m = ((CH && CH.chat) || []).find(x => x.id === msgId);
  if (!m || !m.rule) return;
  try {
    MEM = await api("/api/memory/rules", { text: m.rule.text, avoid: m.rule.avoid });
    ruleSaved.add(msgId);
    renderDock();
    renderMem();
    toast("Regola salvata: vale per tutto il libro.");
    await afterMemChange();
  } catch (e) { toast(e.message); }
}

async function addRule() {
  const text = $("#newRule").value.trim();
  const avoid = $("#newAvoid").value.trim();
  if (text.length < 3) { toast("Scrivi la regola."); return; }
  try {
    MEM = await api("/api/memory/rules", { text, avoid });
    renderMem();
    toast("Regola salvata: vale per tutto il libro.");
    await afterMemChange();
  } catch (e) { toast(e.message); }
}

async function saveRuleEdit(id) {
  const text = $("#erText").value.trim();
  const avoid = $("#erAvoid").value.trim();
  try {
    MEM = await api(`/api/memory/rules/${encodeURIComponent(id)}`, { text, avoid });
    editingRule = null;
    renderMem();
    toast("Regola aggiornata.");
    await afterMemChange();
  } catch (e) { toast(e.message); }
}

async function deleteRule(id) {
  if (!confirm("Elimino questa regola dal libro?")) return;
  try {
    MEM = await api(`/api/memory/rules/${encodeURIComponent(id)}`, { action: "delete" });
    renderMem();
    toast("Regola eliminata.");
    await afterMemChange();
  } catch (e) { toast(e.message); }
}

/* -------------------------------------------------------------- registro */

function timeOf(iso) {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleTimeString("it-IT", { hour: "2-digit", minute: "2-digit" });
}

function histHtml() {
  if (!CH) return "";
  const rows = [];
  (CH.history || []).forEach((h, i) => rows.push({ kind: "ch", i, n: (CH.history || []).length - i, ...h }));
  CH.paragraphs.forEach(p => (p.history || []).forEach((h, i) => rows.push({ kind: "p", pid: p.id, i, ...h })));
  rows.sort((a, b) => String(b.at).localeCompare(String(a.at)));
  if (!rows.length) return `<div class="dempty">Nessuna azione su questo capitolo.</div>`;
  return `<div class="sec">
    <div class="sec-h"><span>Registro</span><span class="sec-n">${rows.length}</span></div>
    <div class="hlist">${rows.slice(0, 12).map(r => `<div class="hrow">
      <span class="hw">${r.who === "aiutante" ? "aiutante" : "tu"}</span>
      <span class="ht">${r.kind === "ch" ? "" : `par. ${r.pid} · `}${esc(r.what)}</span>
      <span class="ha">${timeOf(r.at)}</span>
      <button class="btn small" data-${r.kind === "ch" ? "undoch" : "undop"}="${r.kind === "ch" ? r.n : r.pid}"
        title="Torna a prima di questa azione">↶</button>
    </div>`).join("")}</div>
    <div class="mnote">Le azioni di capitolo si annullano insieme, in un colpo solo.</div>
  </div>`;
}

function renderSide() {
  $("#sideHint").innerHTML = CH
    ? `${CH.open} ${CH.open === 1 ? "proposta aperta" : "proposte aperte"} · ${STATUS[CH.status] || "Vuoto"}`
    : "Nessun capitolo.";
  const hist = $("#sideHist");
  if (hist) hist.innerHTML = histHtml();
  $("#integFoot").innerHTML = `<div class="foot-row">
      <button class="btn small" id="undoCh" ${CH && CH.canUndo ? "" : "disabled"} title="Annulla l’ultima azione del capitolo">↶ Annulla</button>
      <button class="btn small" id="redoCh" ${CH && CH.canRedo ? "" : "disabled"} title="Ripeti l’azione annullata">↷ Ripeti</button>
    </div>`;
  if ($("#undoCh")) $("#undoCh").onclick = () => chapterHistory("undo");
  if ($("#redoCh")) $("#redoCh").onclick = () => chapterHistory("redo");
}

async function chapterHistory(what) {
  try {
    CH = await api(`/api/chapters/${CH.id}/${what}`, {});
    await refreshProject();
    renderAll();
    if (MODE === "bozze") await showDrafts();
    toast(what === "undo" ? "Azione annullata." : "Azione ripetuta.");
  } catch (e) {
    toast(e.message);
  }
}

async function undoChapterSteps(n) {
  for (let i = 0; i < n; i++) {
    try {
      CH = await api(`/api/chapters/${CH.id}/undo`, {});
    } catch (e) {
      toast(e.message);
      break;
    }
  }
  await refreshProject();
  renderAll();
  if (MODE === "bozze") await showDrafts();
  toast(`Tornato indietro di ${n} ${n === 1 ? "azione" : "azioni"}.`);
}

async function undoParagraph(pid) {
  try {
    await api(`/api/paragraphs/${pid}/undo`, {});
    await afterEdit(pid);
    toast("Azione del paragrafo annullata.");
  } catch (e) {
    toast(e.message);
  }
}

/* ------------------------------------------------- struttura e importazione */

let sh = null;

async function openSheet() {
  $("#sheet").classList.add("on");
  await loadSheet();
}

function closeSheet() {
  $("#sheet").classList.remove("on");
}

async function loadSheet() {
  try {
    sh = await api("/api/document");
    renderSheet();
  } catch (e) {
    toast(e.message);
  }
}

function blockRow(b) {
  const t = esc(String(b.text || "").replace(/\s+/g, " ").slice(0, 90));
  if (b.kind === "heading") {
    return `<div class="blk h">
      <span class="tag">H${b.level}</span>
      <span class="t">${t}</span>
      <select class="sel" data-lvl="${b.id}" aria-label="Livello">
        <option value="1" ${b.level === 1 ? "selected" : ""}>capitolo</option>
        <option value="2" ${b.level === 2 ? "selected" : ""}>sottocapitolo</option>
        <option value="3" ${b.level === 3 ? "selected" : ""}>sottosezione</option>
        <option value="0">testo</option>
      </select></div>`;
  }
  if (b.kind === "skip") {
    return `<div class="blk skip"><span class="tag">—</span><span class="t">${t}</span>
      <button class="btn small" data-text="${b.id}">rimetti</button></div>`;
  }
  return `<div class="blk"><span class="tag">¶</span><span class="t">${t}</span>
    <span class="meta">${b.words} parole</span>
    <button class="btn small" data-skip="${b.id}">escludi</button></div>`;
}

function renderSheet() {
  const d = sh.document;
  const tot = sh.totals;
  $("#shMeta").textContent = `${d.name || "senza nome"} · ${d.blocks.length} blocchi · ${d.candidates.length} candidati · ${tot.approved}/${tot.total}`;

  $("#shBody").innerHTML = `
    <section class="sh-sec">
      <div class="sh-lbl">Importa un testo nuovo</div>
      <input class="inp" id="shName" placeholder="Nome del documento" value="${esc(d.name || "")}">
      <textarea class="ta" id="shText" placeholder="Incolla qui il testo. Ogni paragrafo è separato da una riga vuota."></textarea>
      <div class="sh-row">
        <button class="btn primary" id="shImport">Importa</button>
        <label class="btn file">Carica un .docx<input type="file" id="shFile" accept=".docx" hidden></label>
        <button class="btn" id="shAnalyze">Prepara la struttura con l’IA</button>
        <button class="btn" id="shSample">Apri Alice</button>
      </div>
      <div class="sh-note">Il .docx si legge senza copiare e incollare; i titoli veri di Word valgono subito. L’IA sceglie solo quali righe sono titoli, il testo non viene riscritto.</div>
    </section>
    <section class="sh-sec">
      <div class="sh-lbl">Struttura attuale</div>
      <div class="blks">${d.blocks.map(blockRow).join("") || `<div class="tree-empty">Nessun blocco.</div>`}</div>
    </section>`;

  $("#shImport").onclick = doImport;
  $("#shAnalyze").onclick = doAnalyze;
  $("#shSample").onclick = () => doSample();
  $("#shFile").onchange = uploadDocx;

  $("#shBody").querySelectorAll("[data-lvl]").forEach(sel => {
    sel.onchange = async () => {
      const level = Number(sel.value);
      await blockAct(level === 0 ? { id: Number(sel.dataset.lvl), kind: "text" } : { id: Number(sel.dataset.lvl), kind: "heading", level });
    };
  });
  $("#shBody").querySelectorAll("[data-skip]").forEach(b => {
    b.onclick = () => blockAct({ id: Number(b.dataset.skip), kind: "skip" });
  });
  $("#shBody").querySelectorAll("[data-text]").forEach(b => {
    b.onclick = () => blockAct({ id: Number(b.dataset.text), kind: "text" });
  });
}

async function blockAct(body) {
  try {
    sh = await api("/api/document/block", body);
    renderSheet();
    await refreshProject();
    const id = firstUnitId(flatUnits());
    if (id !== null) await openUnit(id);
  } catch (e) {
    toast(e.message);
  }
}

async function doImport() {
  const text = $("#shText").value.trim();
  const name = $("#shName").value.trim() || "Documento importato";
  if (!text) { toast("Incolla un testo."); return; }
  if (!confirm("Il testo nuovo sostituisce quello aperto e azzera lo stato dei capitoli.\nPrima salvo una copia in data/backups. Continuo?")) return;
  await runImport(name, text, false);
}

async function uploadDocx() {
  const input = $("#shFile");
  const file = input.files && input.files[0];
  if (!file) return;
  if (!/\.docx$/i.test(file.name)) {
    toast("Serve un file .docx di Word.");
    input.value = "";
    return;
  }
  if (file.size > 25 * 1024 * 1024) {
    toast("Il file è troppo grande: massimo 25 MB.");
    input.value = "";
    return;
  }
  if (!confirm(`Carico «${file.name}»: sostituisce il documento aperto e azzera lo stato dei capitoli.\nPrima salvo una copia in data/backups. Continuo?`)) {
    input.value = "";
    return;
  }
  await sendDocx(file, false);
}

async function sendDocx(file, force) {
  const name = file.name.replace(/\.docx$/i, "");
  const url = `/api/document/docx?name=${encodeURIComponent(name)}${force ? "&force=1" : ""}`;
  try {
    const r = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/vnd.openxmlformats-officedocument.wordprocessingml.document" },
      body: file
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) {
      const err = new Error(d.error || "Errore del server.");
      err.code = d.code || null;
      throw err;
    }
    sh = d;
    renderSheet();
    await refreshProject();
    const id = firstUnitId(flatUnits());
    if (id !== null) await openUnit(id);
    toast(`${sh.document.blocks.length} blocchi da «${file.name}». Copia in ${sh.backup || "non salvata"}.`);
  } catch (e) {
    if (e.code === "approved" && !force) {
      if (!confirm(`${e.message}\n\nLa copia la salvo prima di sostituire. Vuoi andare avanti?`)) {
        $("#shFile").value = "";
        return;
      }
      return sendDocx(file, true);
    }
    toast(e.message);
  } finally {
    const input = $("#shFile");
    if (input) input.value = "";
  }
}

async function runImport(name, text, force) {
  try {
    sh = await api("/api/document/import", { name, text, force });
    renderSheet();
    await refreshProject();
    const id = firstUnitId(flatUnits());
    if (id !== null) await openUnit(id);
    toast(`${sh.document.blocks.length} blocchi, ${sh.document.candidates.length} candidati. Copia in ${sh.backup || "non salvata"}.`);
  } catch (e) {
    if (e.code === "approved" && !force) {
      if (!confirm(`${e.message}\n\nLa copia la salvo prima di sostituire. Vuoi andare avanti?`)) return;
      return runImport(name, text, true);
    }
    toast(e.message);
  }
}

async function doAnalyze() {
  const btn = $("#shAnalyze");
  const old = btn.textContent;
  btn.disabled = true;
  btn.textContent = "Cerco i titoli…";
  try {
    const d = await api("/api/document/analyze", {});
    sh = d;
    renderSheet();
    await refreshProject();
    toast(`${d.found} titoli trovati.`);
  } catch (e) {
    toast(e.message);
  } finally {
    btn.disabled = false;
    btn.textContent = old;
  }
}

async function doSample(force = false) {
  if (!force && !confirm("Riapro il testo di esempio e azzero lo stato.\nPrima salvo una copia in data/backups. Continuo?")) return;
  try {
    const d = await api("/api/document/sample", { force });
    sh = d;
    P = d.project;
    renderSheet();
    renderTop();
    renderTree();
    const id = firstUnitId(flatUnits());
    if (id !== null) await openUnit(id);
    toast(`Testo di esempio riaperto. Copia in ${d.backup || "non salvata"}.`);
  } catch (e) {
    if (e.code === "approved" && !force) {
      if (!confirm(`${e.message}\n\nLa copia la salvo prima. Vuoi andare avanti?`)) return;
      return doSample(true);
    }
    toast(e.message);
  }
}

/* ---------------------------------------------------------------- eventi */

document.querySelectorAll("[data-mode]").forEach(b => b.onclick = () => {
  const mode = b.dataset.mode;
  try { location.hash = mode === "bozze" ? "#/bozze" : ""; } catch { /* niente */ }
  setMode(mode);
});

window.addEventListener("hashchange", () => {
  const mode = location.hash.startsWith("#/bozze") ? "bozze" : "lavoro";
  if (mode !== MODE) setMode(mode);
});

$("#structBtn").onclick = openSheet;
$("#shClose").onclick = closeSheet;
$("#sheet").addEventListener("click", ev => { if (ev.target.id === "sheet") closeSheet(); });

$("#tree").addEventListener("click", ev => {
  const toggle = ev.target.closest("[data-toggle-unit]");
  const head = ev.target.closest("[data-unit]");
  if (toggle && head) {
    const id = String(toggle.dataset.toggleUnit);
    if (closed.has(id)) closed.delete(id); else closed.add(id);
    renderTree();
    return;
  }
  if (head) openUnit(Number(head.dataset.unit));
});

// La scheda della proposta si apre al passaggio del mouse sulla parte colorata.
hoverProposal($("#apList"), false);
hoverProposal($("#draftsBody"), true);

let hoverTimer = 0;
$("#pop").addEventListener("mouseenter", () => clearTimeout(hoverTimer));
$("#pop").addEventListener("mouseleave", () => { hoverTimer = setTimeout(closePop, 250); });

$("#apList").addEventListener("input", ev => {
  const el = ev.target.closest(".ap-text");
  if (!el) return;
  el.classList.add("saving");
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => { if (document.activeElement !== el) saveParagraph(el); }, 900);
});
$("#apList").addEventListener("blur", ev => {
  const t = ev.target;
  if (t && t.id === "chTitle") { clearTimeout(saveTimer); saveTitle(t); return; }
  const el = t && t.closest ? t.closest(".ap-text") : null;
  if (!el) return;
  clearTimeout(saveTimer);
  saveParagraph(el);
}, true);

$("#draftsBody").addEventListener("input", ev => {
  const el = ev.target.closest(".ap-text");
  if (!el) return;
  el.classList.add("saving");
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => { if (document.activeElement !== el) saveDraftParagraph(el); }, 900);
});
$("#draftsBody").addEventListener("blur", ev => {
  const el = ev.target.closest && ev.target.closest(".ap-text");
  if (!el) return;
  clearTimeout(saveTimer);
  saveDraftParagraph(el);
}, true);

$("#draftsBody").addEventListener("click", ev => {
  const en = ev.target.closest("[data-en]");
  if (en) {
    const box = $(`#en-${en.dataset.en}`);
    if (box) box.hidden = !box.hidden;
    return;
  }
  const ok = ev.target.closest("[data-dr-ok]");
  if (ok) { draftAct(ok.dataset.drOk, "approve"); return; }
  const re = ev.target.closest("[data-dr-reopen]");
  if (re) { draftAct(re.dataset.drReopen, "reopen"); return; }
  const p = ev.target.closest("[data-pid]");
  if (p) {
    const sec = p.closest("[data-ch]");
    if (sec) focusChapter(Number(sec.dataset.ch));
  }
});

$("#draftList").addEventListener("click", ev => {
  const b = ev.target.closest("[data-drjump]");
  if (b) jumpToDraft(b.dataset.drJump);
});

$("#draftsBody").addEventListener("scroll", () => {
  clearTimeout(draftScrollTimer);
  draftScrollTimer = setTimeout(updateDraftFoot, 120);
});
let draftScrollTimer = 0;

async function saveDraftParagraph(el) {
  const pid = Number(el.dataset.pid);
  const p = PARA.get(pid);
  if (!p) return;
  const text = el.innerText.replace(/\n$/, "");
  el.classList.remove("saving");
  if (text === p.text) return;
  try {
    await api(`/api/paragraphs/${pid}/text`, { text });
    await refreshProject();
    await showDrafts();
    toast("Testo salvato. Il capitolo torna nelle bozze.");
  } catch (e) {
    toast(e.message);
  }
}

$("#dockBody").addEventListener("click", ev => {
  const u = ev.target.closest("[data-undo]");
  const k = ev.target.closest("[data-keep]");
  const s = ev.target.closest("[data-saverule]");
  if (k) { confChg.add(k.dataset.keep); renderDock(); toast("Modifica confermata."); return; }
  if (u) { confChg.delete(u.dataset.undo); undoChat(u.dataset.undo); return; }
  if (s) { saveRuleFromChat(s.dataset.saverule); return; }
});

$("#sideHist").addEventListener("click", ev => {
  const c = ev.target.closest("[data-undoch]");
  const p = ev.target.closest("[data-undop]");
  if (c) { undoChapterSteps(Number(c.dataset.undoch)); return; }
  if (p) undoParagraph(Number(p.dataset.undop));
});

$("#side").querySelectorAll("[data-side]").forEach(b => b.onclick = () => showSideTab(b.dataset.side));
$("#quoteClose").onclick = () => { QUOTE = null; renderQuote(); };

document.addEventListener("mouseup", () => { setTimeout(takeSelection, 10); });
document.addEventListener("touchend", () => setTimeout(takeSelection, 30));
$("#sbYes").onclick = selectionToPrompt;
$("#sbNo").onclick = () => { hideSelBar(); clearNativeSelection(); };
document.addEventListener("mousedown", ev => {
  if (!ev.target.closest || !ev.target.closest("#selbar")) hideSelBar();
}, true);

document.addEventListener("click", ev => {
  const pop = $("#pop");
  if (!pop.classList.contains("on")) return;
  if (pop.contains(ev.target) || ev.target.closest("[data-ids],[data-rids],[data-eid],[data-sig]")) return;
  closePop();
});

document.addEventListener("keydown", ev => {
  if (ev.key === "Escape") {
    closePop();
    closeSheet();
    if (!$("#selbar").hidden) { hideSelBar(); clearNativeSelection(); }
  }
});

// Due finestre aperte: al ritorno in primo piano si rilegge il capitolo.
window.addEventListener("focus", async () => {
  if (!CH) return;
  try {
    CH = await api(`/api/chapters/${CH.id}`);
    await refreshProject();
    if (MODE === "bozze") await showDrafts();
    else { renderCenter(); renderSide(); renderDock(); }
  } catch { /* niente */ }
});

boot();
