"use strict";

const $ = (s, r = document) => r.querySelector(s);
const esc = s => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const STATUS = { empty: "Vuoto", draft: "Bozza", ready: "Pronto", handed: "Consegnato", approved: "Approvato" };
const PILL = { empty: "todo", draft: "draft", ready: "ready", handed: "handed", approved: "approved" };
const KIND = { letterale: "letterale", idiomatico: "idiomatico", voce: "voce" };

let P = null;
let V = null;
let cur = 1;
let asking = false;
let askSeq = 0;
let dcTimer = 0;
const closed = new Set();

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
  setTimeout(() => t.remove(), 3000);
}

/* ------------------------------------------------------------ avvio */

function firstParagraph(chapters) {
  for (const c of chapters || []) {
    if (c.paragraphs.length) return c.paragraphs[0].id;
    for (const s of c.subs) if (s.paragraphs.length) return s.paragraphs[0].id;
  }
  return null;
}

async function boot() {
  try {
    P = await api("/api/project");
    const id = firstParagraph(P.chapters);
    if (id === null) {
      renderTop();
      renderTree();
      renderDock();
      toast("Nessun paragrafo. Apri «Struttura» e importa un testo.");
      return;
    }
    cur = id;
    renderTop();
    renderTree();
    await select(cur);
    loadMem(true).then(renderMem, e => toast(e.message));
  } catch (e) {
    toast(e.message);
  }
}

async function select(id) {
  cur = id;
  closePop();
  try {
    const d = await api(`/api/paragraphs/${id}`);
    V = d.paragraph;
    render();
    renderDock();
  } catch (e) {
    toast(e.message);
    return;
  }
}

async function refresh() {
  try {
    P = await api("/api/project");
    renderTop();
    renderTree();
  } catch (e) {
    toast(e.message);
  }
}

async function act(path, body = {}) {
  try {
    const d = await api(path, body);
    if (d.paragraph) V = d.paragraph;
    await refresh();
    return d;
  } catch (e) {
    toast(e.message);
    return null;
  }
}

/* ------------------------------------------------------------ testata */

function totals() {
  let approved = 0, total = 0;
  (P.chapters || []).forEach(c => { approved += c.approved; total += c.total; });
  return { approved, total };
}

function render() {
  if (!V) return;
  renderTop();
  renderTree();
  renderCenter();
  renderSide();
}

function renderTop() {
  $("#docTitle").textContent = P.title;
  $("#langs").innerHTML = `<b>${esc(P.from)}</b> → <b>${esc(P.to)}</b>`;
  $("#prov").textContent = P.provider === "stub" ? "demo" : (P.provider || "");
  const t = totals();
  $("#progTxt").innerHTML = `<b>${t.approved}</b>/${t.total}`;
  $("#progFill").style.width = t.total ? `${(t.approved / t.total) * 100}%` : "0%";
  $("#railN").textContent = `${t.approved}/${t.total}`;

  const b = $("#askBtn");
  b.textContent = asking ? "Sto chiedendo…" : (V && V.text ? "Chiedi di nuovo" : "Chiedi all’aiutante");
  b.disabled = asking || !V || V.handed || V.approved;
}

/* ------------------------------------------------------------ albero */

function leafHtml(p) {
  const st = p.approved ? "approved" : p.status === "handed" ? "handed" : p.status === "draft" ? "draft" : "";
  return `<button class="leaf" data-pid="${p.id}" aria-current="${p.id === cur}">
    <span class="i">${String(p.id).padStart(2, "0")}</span>
    <span class="nm">${esc(p.label || "Senza testo")}</span>
    <span class="st ${st}"></span>
  </button>`;
}

function nodeHtml(n, depth) {
  const open = !closed.has(n.id);
  const kids = [
    ...n.subs.map(s => nodeHtml(s, depth + 1)),
    ...n.paragraphs.map(leafHtml)
  ].join("");
  return `<div class="node d${depth}">
    <button class="nh" data-toggle="${n.id}" aria-expanded="${open}">
      <span class="car">${open ? "▾" : "▸"}</span>
      <span class="nm">${esc(n.title)}</span>
      <span class="c">${n.approved}/${n.total}</span>
      <i class="dot ${n.status}"></i>
    </button>
    <div class="kids" ${open ? "" : "hidden"}>${kids}</div>
  </div>`;
}

function renderTree() {
  const el = $("#tree");
  el.innerHTML = (P.chapters || []).map(c => nodeHtml(c, 0)).join("")
    || `<div class="tree-empty">Nessun capitolo.</div>`;
}

$("#tree").addEventListener("click", ev => {
  const tog = ev.target.closest("[data-toggle]");
  if (tog) {
    const id = tog.dataset.toggle;
    if (closed.has(id)) closed.delete(id); else closed.add(id);
    renderTree();
    return;
  }
  const leaf = ev.target.closest("[data-pid]");
  if (leaf) select(Number(leaf.dataset.pid));
});

/* ------------------------------------------------------------ centro */

function segsHtml(v) {
  return v.segs.map(s => {
    if (!s.src && !s.pend) return esc(s.t);
    const cls = ["w", s.src ? P.helpers[s.src].cls : P.helpers.ai.cls];
    if (s.pend) cls.push("pend");
    const attr = s.pend && s.ids ? ` data-ids="${s.ids.join(",")}"` : s.editId ? ` data-eid="${s.editId}"` : "";
    return `<span class="${cls.join(" ")}"${attr}>${esc(s.t)}</span>`;
  }).join("");
}

function renderCenter() {
  const p = V.where || null;
  const src = $("#srcText");
  const srcBlock = findSource(V.id);
  src.innerHTML = srcBlock.split("\n").map(t => `<p>${esc(t)}</p>`).join("");
  $("#srcMeta").textContent = `par. ${V.id} · ${srcBlock.trim().split(/\s+/).filter(Boolean).length} parole`;
  $("#srcWhere").textContent = p ? [p.chapter, p.sub].filter(Boolean).join(" › ") : "";
  $("#apMeta").textContent = `${V.words} parole${V.manual ? " · toccato da te" : ""}`;
  $("#apLabel").textContent = V.approved ? "Traduzione approvata" : "Traduzione";

  const ap = $("#apText");
  ap.innerHTML = V.text ? segsHtml(V) : "";
  ap.dataset.ph = asking
    ? "L’aiutante sta scrivendo la prima versione…"
    : "L’aiutante scrive quando lo chiedi. Puoi anche scrivere qui.";
  ap.setAttribute("contenteditable", "true");

  $("#apNote").textContent = V.approved
    ? "Approvato. Puoi correggere a mano: salvo quando esci dalla casella."
    : V.handed
      ? "È nell’editor. Puoi correggere anche qui: salvo quando esci dalla casella."
      : "Scrivi qui: salvo quando esci dalla casella.";

  let n = 0;
  V.segs.forEach(s => { if (s.src) n++; });
  $("#legend").innerHTML = `<span class="lg ${n ? "" : "off"}" style="--c:${P.helpers.ai.color}"><i></i>Aiutante${n ? ` ${n}` : ""}</span>
    <span class="note" style="margin-left:auto">una firma sola: l’aiutante propone, tu decidi</span>`;
}

function findSource(id) {
  for (const c of P.chapters) {
    for (const s of c.subs) {
      const hit = s.paragraphs.find(p => p.id === id);
      if (hit) return hit.source || "";
    }
    const hit = c.paragraphs.find(p => p.id === id);
    if (hit) return hit.source || "";
  }
  return "";
}

/* ------------------------------------------------------------ aiutante */

const LABEL = { pend: "aperta", acc: "accettata", rej: "rifiutata", sup: "superata" };

function item(e) {
  return `<div class="pitem ${e.st === "acc" ? "ok" : e.st === "rej" || e.st === "sup" ? "no" : ""}">
    <div class="pt"><b>${esc(e.from)}</b> → <b>${esc(e.to)}</b></div>
    <div class="pw2"><span class="tag">${KIND[e.kind] || "idiomatico"}</span> ${esc(e.why || "")}</div>
    ${e.warn ? `<div class="warn">! ${esc(e.warn)}</div>` : ""}
    <div class="pr">${e.st === "pend"
      ? `<button class="btn small okb" data-acc="${e.id}" ${e.warn ? "disabled" : ""}>✓ Accetta</button><button class="btn small" data-rej="${e.id}">✕ Rifiuta</button>`
      : `<span class="tag">${LABEL[e.st]}</span>${e.st === "acc" || e.st === "rej"
        ? `<button class="btn small" data-undecide="${e.id}" title="Rimetti la proposta in attesa">↶ Annulla la decisione</button>` : ""}`}</div>
  </div>`;
}

$("#sideNotes").addEventListener("click", ev => {
  const a = ev.target.closest("[data-acc]");
  const r = ev.target.closest("[data-rej]");
  const u = ev.target.closest("[data-undecide]");
  const na = ev.target.closest("[data-note-acc]");
  const nr = ev.target.closest("[data-note-rej]");
  if (a) decideEdit(a.dataset.acc, "accept");
  if (r) decideEdit(r.dataset.rej, "reject");
  if (u) decideEdit(u.dataset.undecide, "undo");
  if (na) noteAct(na.dataset.noteAcc, "apply");
  if (nr) noteAct(nr.dataset.noteRej, "dismiss");
});

$("#sideHist").addEventListener("click", ev => {
  const b = ev.target.closest("[data-hist]");
  if (b) undoTo(Number(b.dataset.hist) + 1);
});

async function noteAct(noteId, move) {
  const d = await act(`/api/paragraphs/${cur}/note`, { noteId, action: move });
  if (!d) return;
  render();
  toast(move === "apply" ? "Proposta applicata." : "Proposta ignorata.");
}

/* ------------------------------------------------------------ il paragrafo */

const NST = { pend: "proposta", info: "risposta", app: "applicata", no: "ignorata" };

function notesHtml() {
  const list = (V.notes || []).filter(n => n.answer);
  if (!list.length) return "";
  return `<div class="sec"><div class="sec-h"><span>Domande</span><span class="sec-n">${list.length}</span></div>`
    + list.slice().reverse().slice(0, 6).map(n => `<div class="nitem">
      <div class="nq"><b>«${esc(n.selection)}»</b> ${esc(n.question || "")}</div>
      <div class="na">${esc(n.answer)}</div>
      ${n.from ? `<div class="npp"><div class="pt">${esc(n.from)} → <b>${esc(n.to)}</b></div>
        ${n.st === "pend" ? `<button class="btn small okb" data-note-acc="${n.id}">✓ Applica</button>
          <button class="btn small" data-note-rej="${n.id}">✕ Ignora</button>`
          : `<span class="nst">${NST[n.st] || n.st}</span>`}</div>` : ""}
    </div>`).join("") + `</div>`;
}

function renderSide() {
  const pill = $("#apPill");
  pill.textContent = STATUS[V.status] || "Vuoto";
  pill.className = `pill ${PILL[V.status] || "todo"}`;

  $("#sideHint").innerHTML = asking
    ? `<span class="dotp"></span>L’aiutante sta scrivendo…`
    : V.open > 0
      ? `<span class="dotp"></span>${V.open} ${V.open === 1 ? "proposta nel testo" : "proposte nel testo"}: punta una parte colorata.`
      : V.text
        ? "Nessuna proposta aperta. «Chiedi di nuovo» ne chiede altre."
        : "Nessun testo. Chiedi la prima versione, oppure scrivi qui.";

  const checks = V.checks || [];
  const bad = checks.filter(c => !c.ok);
  $("#sideChecks").innerHTML = `<div class="sec">
    <div class="sec-h"><span>Controlli</span><span class="sec-n">${bad.length ? `${bad.length} da guardare` : "tutto ok"}</span></div>
    ${bad.map(c => `<div class="icheck no"><i>!</i><div><b>${esc(c.label)}</b><span>${esc(c.detail)}</span></div></div>`).join("")
    || `<div class="icheck ok"><i>✓</i><div><b>Nessun avviso</b><span>${checks.length} controlli a posto.</span></div></div>`}
    </div>`;

  $("#sideNotes").innerHTML = notesHtml();

  const hist = $("#sideHist");
  if (hist) hist.innerHTML = histHtml();

  const foot = $("#integFoot");
  const tools = `<div class="foot-row">
      <button class="btn small" id="undoBtn" ${V.canUndo ? "" : "disabled"} title="Annulla l’ultima azione">↶ Annulla</button>
      <button class="btn small" id="redoBtn" ${V.canRedo ? "" : "disabled"} title="Ripeti l’azione annullata">↷ Ripeti</button>
      ${V.open ? `<button class="btn small" id="accAllBtn" title="Accetta tutte le proposte senza avvisi">✓ Tutte</button>
        <button class="btn small" id="rejAllBtn" title="Rifiuta tutte le proposte aperte">✕ Tutte</button>` : ""}
    </div>`;

  let main = "";
  if (V.approved) {
    main = `<span class="h2">Approvato. Puoi correggere a mano o riaprire.</span>
      <button class="btn small" id="reopenBtn">↺ Riapri il paragrafo</button>`;
  } else if (V.handed) {
    main = `<button class="btn small primary" id="approveBtn">✓ Approva il paragrafo</button>
      <button class="btn small" id="reopenBtn">Riapri le decisioni</button>`;
  } else if (!V.text) {
    main = `<button class="btn small primary" id="firstBtn">✎ Scrivi la prima versione</button>
      <span class="h2">L’aiutante scrive solo se lo chiedi.</span>`;
  } else {
    const block = V.open > 0;
    main = `<button class="btn small primary" id="handoffBtn" ${block ? "disabled" : ""}>✓ Passa all’editor</button>
      <span class="h2">${block ? "Prima decidi le proposte nel testo." : "Poi approvi."}</span>`;
  }

  foot.innerHTML = tools + main;
  $("#undoBtn").onclick = () => undoAct("undo");
  $("#redoBtn").onclick = () => undoAct("redo");
  if ($("#accAllBtn")) $("#accAllBtn").onclick = () => decideAllAct("accept");
  if ($("#rejAllBtn")) $("#rejAllBtn").onclick = () => decideAllAct("reject");
  if ($("#firstBtn")) $("#firstBtn").onclick = () => runAsk(cur, true);
  if ($("#approveBtn")) $("#approveBtn").onclick = approvePara;
  if ($("#reopenBtn")) $("#reopenBtn").onclick = () => handoffAct("reopen");
  if ($("#handoffBtn") && !$("#handoffBtn").disabled) $("#handoffBtn").onclick = () => handoffAct("handoff");
}

/* ------------------------------------------------ registro e annulla */

function timeOf(iso) {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleTimeString("it-IT", { hour: "2-digit", minute: "2-digit" });
}

function histHtml() {
  const list = (V.history || []).slice().reverse();
  if (!list.length) return "";
  return `<div class="sec">
    <div class="sec-h"><span>Registro</span><span class="sec-n">${list.length}</span></div>
    <div class="hlist">${list.slice(0, 8).map((h, i) => `<div class="hrow">
      <span class="hw">${h.who === "aiutante" ? "aiutante" : "tu"}</span>
      <span class="ht">${esc(h.what)}</span>
      <span class="ha">${timeOf(h.at)}</span>
      <button class="btn small" data-hist="${i}" title="Torna a prima di questa azione">↶</button>
    </div>`).join("")}</div>
    <div class="mnote">Ogni riga si può annullare. Le ultime 20 azioni restano in memoria.</div>
  </div>`;
}

async function undoAct(what) {
  const d = await act(`/api/paragraphs/${cur}/${what}`, {});
  if (!d) return;
  render();
  renderDock();
  toast(what === "undo" ? "Azione annullata." : "Azione ripetuta.");
}

async function decideAllAct(action) {
  const d = await act(`/api/paragraphs/${cur}/edits/decide-all`, { action });
  if (!d) return;
  render();
  toast(`${d.decided} ${d.decided === 1 ? "proposta" : "proposte"} ${action === "accept" ? "accettate" : "rifiutate"}`
    + (d.skipped ? ` · ${d.skipped} fermate dai controlli` : "") + ".");
}

async function undoTo(n) {
  for (let i = 0; i < n; i++) {
    const d = await act(`/api/paragraphs/${cur}/undo`, {});
    if (!d) break;
  }
  render();
  renderDock();
  toast(`Tornato indietro di ${n} ${n === 1 ? "azione" : "azioni"}.`);
}

/* ------------------------------------------------------------ scheda parola */

function openPop(ids, anchor) {
  const edits = ids.map(id => V.edits.find(e => e.id === id)).filter(Boolean);
  if (!edits.length) return;
  const pend = edits.filter(e => e.st === "pend");
  const pop = $("#pop");
  pop.innerHTML = `<button class="px" aria-label="Chiudi">✕</button>
    <div class="ph"><i style="--c:${P.helpers.ai.color}"></i>${esc(P.helpers.ai.short)}
      <span class="tag">${pend.length ? `${pend.length} ${pend.length === 1 ? "proposta" : "proposte"}` : LABEL[edits[0].st]}</span></div>
    <div class="pw">«${esc(edits[0].from)}»</div>
    ${edits.map(e => `<div class="prop">
      <div class="av" style="--c:${P.helpers[e.h].color}">${P.helpers[e.h].sign}</div>
      <div>
        <div class="pn">${esc(P.helpers[e.h].name)} <span class="tag">${KIND[e.kind] || "idiomatico"}</span></div>
        <div class="pt">${esc(e.to)}</div>
        <div class="pw2">${esc(e.why || "")}</div>
        ${e.warn ? `<div class="warn">! ${esc(e.warn)}</div>` : ""}
        ${e.st === "pend" ? `<div class="pr">
          <button class="btn small okb" data-acc="${e.id}" ${e.warn ? "disabled" : ""}>✓ Accetta</button>
          <button class="btn small" data-rej="${e.id}">✕ Rifiuta</button>
        </div>` : `<div class="pr"><span class="tag">${LABEL[e.st]}</span>${e.st === "acc" || e.st === "rej"
          ? `<button class="btn small" data-undecide="${e.id}" title="Rimetti la proposta in attesa">↶ Annulla la decisione</button>` : ""}</div>`}
      </div></div>`).join("")}
    <div class="pf">Solo il tuo clic cambia il testo.</div>`;
  pop.dataset.anchor = "1";

  pop.classList.add("on");
  const r = anchor.getBoundingClientRect();
  const w = Math.min(330, innerWidth - 20);
  const left = Math.max(8, Math.min(r.left, innerWidth - w - 8));
  pop.style.left = `${left}px`;
  const h = pop.offsetHeight;
  const top = r.bottom + 8 + h > innerHeight ? Math.max(8, r.top - h - 8) : r.bottom + 8;
  pop.style.top = `${top}px`;

  pop.querySelector(".px").onclick = closePop;
  pop.querySelectorAll("[data-acc]").forEach(b => b.onclick = () => decideEdit(b.dataset.acc, "accept"));
  pop.querySelectorAll("[data-rej]").forEach(b => b.onclick = () => decideEdit(b.dataset.rej, "reject"));
  pop.querySelectorAll("[data-undecide]").forEach(b => b.onclick = () => decideEdit(b.dataset.undecide, "undo"));
}

function closePop() {
  $("#pop").classList.remove("on");
  $("#pop").innerHTML = "";
}

async function decideEdit(editId, action) {
  const d = await act(`/api/paragraphs/${cur}/edits/${editId}`, { action });
  if (!d) return;
  closePop();
  render();
  toast(action === "accept" ? "Scelta accettata."
    : action === "reject" ? "Proposta rifiutata."
      : "Decisione annullata: la proposta è di nuovo in attesa.");
}

async function handoffAct(what) {
  const d = await act(`/api/paragraphs/${cur}/${what}`, {});
  if (!d) return;
  render();
  toast(what === "handoff" ? "Consegnato all’editor." : "Decisioni riaperte.");
}

async function approvePara() {
  const d = await act(`/api/paragraphs/${cur}/approve`, {});
  if (!d) return;
  render();
  toast("Paragrafo approvato.");
}

async function runAsk(id, force) {
  if (asking) return;
  const my = ++askSeq;
  asking = true;
  render();
  try {
    const d = await api(`/api/paragraphs/${id}/suggest`, { force: force === true });
    if (my !== askSeq || cur !== id) return;
    if (!d.skipped) {
      V = d.paragraph;
      await refresh();
      if (force) toast(d.provider === "demo" ? "Proposte demo." : `Proposte da ${d.provider}.`);
    }
  } catch (e) {
    if (my === askSeq) toast(e.message);
  } finally {
    if (my === askSeq) {
      asking = false;
      if (V) render();
    }
  }
}

const ask = () => runAsk(cur, true);

/* ------------------------------------------------------------ pannello struttura */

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
    await refresh();
    if (!V) return;
    const d = await api(`/api/paragraphs/${cur}`);
    V = d.paragraph;
    render();
  } catch (e) {
    toast(e.message);
  }
}

async function doImport() {
  const text = $("#shText").value.trim();
  const name = $("#shName").value.trim() || "Documento importato";
  if (!text) { toast("Incolla un testo."); return; }
  if (!confirm("Il testo nuovo sostituisce quello aperto e azzera lo stato dei paragrafi.\nPrima salvo una copia in data/backups. Continuo?")) return;
  await runImport(name, text, false);
}

/* ------------------------------------------------------------ .docx */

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
  if (!confirm(`Carico «${file.name}»: sostituisce il documento aperto e azzera lo stato dei paragrafi.\nPrima salvo una copia in data/backups. Continuo?`)) {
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
    await refresh();
    const id = firstParagraph(sh.tree);
    if (id !== null) await select(id);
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
    await refresh();
    const id = firstParagraph(sh.tree);
    if (id !== null) await select(id);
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
    await refresh();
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
    const id = firstParagraph(P.chapters);
    if (id !== null) await select(id);
    toast(`Testo di esempio riaperto. Copia in ${d.backup || "non salvata"}.`);
  } catch (e) {
    if (e.code === "approved" && !force) {
      if (!confirm(`${e.message}\n\nLa copia la salvo prima. Vuoi andare avanti?`)) return;
      return doSample(true);
    }
    toast(e.message);
  }
}

/* ------------------------------------------------------------ eventi */

$("#askBtn").onclick = ask;
$("#structBtn").onclick = openSheet;
$("#shClose").onclick = closeSheet;
$("#sheet").addEventListener("click", ev => { if (ev.target.id === "sheet") closeSheet(); });

function spanTarget(el) {
  const span = el.closest("[data-ids],[data-eid]");
  if (!span) return null;
  const ids = span.dataset.ids ? span.dataset.ids.split(",") : [span.dataset.eid];
  return { span, ids };
}

// Punta una parte colorata: la proposta compare da sola.
$("#apText").addEventListener("click", ev => {
  const t = spanTarget(ev.target);
  if (t) openPop(t.ids, t.span);
});

let hoverTimer = 0;

$("#apText").addEventListener("mouseover", ev => {
  const t = spanTarget(ev.target);
  if (!t) return;
  clearTimeout(hoverTimer);
  openPop(t.ids, t.span);
});

$("#apText").addEventListener("mouseout", ev => {
  const t = spanTarget(ev.target);
  if (!t) return;
  clearTimeout(hoverTimer);
  hoverTimer = setTimeout(() => {
    if (!$("#pop").matches(":hover")) closePop();
  }, 350);
});

$("#pop").addEventListener("mouseenter", () => clearTimeout(hoverTimer));
$("#pop").addEventListener("mouseleave", () => {
  hoverTimer = setTimeout(closePop, 250);
});

$("#apText").addEventListener("input", () => {
  $("#apText").classList.add("saving");
  clearTimeout(dcTimer);
  dcTimer = setTimeout(saveText, 700);
});

async function saveText() {
  const text = $("#apText").textContent;
  if (text === V.text) { $("#apText").classList.remove("saving"); return; }
  const d = await act(`/api/paragraphs/${cur}/text`, { text });
  $("#apText").classList.remove("saving");
  if (!d) return;
  render();
}

$("#apText").addEventListener("blur", async () => {
  clearTimeout(dcTimer);
  await saveText();
  renderCenter();
});

/* ------------------------------------------------ chiedi su una parte */

let selv = null;

function selectionHere() {
  const sel = window.getSelection();
  if (!sel || sel.isCollapsed) return null;
  const text = sel.toString().replace(/\s+/g, " ").trim();
  if (text.length < 3) return null;
  const node = sel.anchorNode;
  const inSrc = $("#srcText").contains(node);
  const inAp = $("#apText").contains(node);
  if (!inSrc && !inAp) return null;
  return { text: text.slice(0, 400), where: inSrc ? "source" : "translation" };
}

function openSelBar(s) {
  selv = s;
  $("#sbSel").textContent = `«${s.text}»`;
  $("#sbWhere").textContent = s.where === "source" ? "originale" : "traduzione";
  $("#sbOut").hidden = true;
  $("#sbOut").innerHTML = "";
  $("#selBar").hidden = false;
}

function closeSelBar() {
  $("#selBar").hidden = true;
  selv = null;
}

function showAnswer(n) {
  const o = $("#sbOut");
  o.hidden = false;
  o.innerHTML = `<div class="na2">${esc(n.answer)}</div>`
    + (n.from ? `<div class="np"><div class="pt">${esc(n.from)} → <b>${esc(n.to)}</b></div>
      <div class="pw2">${esc(n.why || "")}</div>
      ${n.st === "pend"
        ? `<div class="pr"><button class="btn small okb" data-sbar-acc="${n.id}">✓ Applica</button>
          <button class="btn small" data-sbar-rej="${n.id}">✕ Ignora</button></div>`
        : `<span class="nst">${NST[n.st] || n.st}</span>`}</div>` : "");
  o.querySelectorAll("[data-sbar-acc]").forEach(b => b.onclick = async () => {
    await noteAct(b.dataset.sbarAcc, "apply");
    closeSelBar();
  });
  o.querySelectorAll("[data-sbar-rej]").forEach(b => b.onclick = async () => {
    await noteAct(b.dataset.sbarRej, "dismiss");
    closeSelBar();
  });
}

async function askSelection() {
  if (!selv) return;
  const b = $("#sbGo");
  b.disabled = true;
  b.textContent = "Sto chiedendo…";
  try {
    const d = await api(`/api/paragraphs/${cur}/ask`, {
      selection: selv.text,
      question: $("#sbQ").value.trim(),
      where: selv.where
    });
    V = d.paragraph;
    await refresh();
    render();
    showAnswer(d.note);
  } catch (e) {
    toast(e.message);
  } finally {
    b.disabled = false;
    b.textContent = "Chiedi all’aiutante";
  }
}

$("#sbGo").onclick = askSelection;
$("#sbClose").onclick = closeSelBar;
document.addEventListener("mouseup", () => {
  const s = selectionHere();
  if (s) openSelBar(s);
});
document.addEventListener("touchend", () => {
  setTimeout(() => {
    const s = selectionHere();
    if (s) openSelBar(s);
  }, 30);
});

$("#resetBtn").onclick = async () => {
  if (!confirm("Riporto il paragrafo all’inizio?")) return;
  const d = await act(`/api/paragraphs/${cur}/reset`, {});
  if (!d) return;
  render();
  toast("Paragrafo riportato all’inizio. Puoi annullare con «↶ Annulla».");
};

document.addEventListener("click", ev => {
  const pop = $("#pop");
  if (!pop.classList.contains("on")) return;
  if (pop.contains(ev.target) || ev.target.closest("[data-ids],[data-eid]")) return;
  closePop();
});

/* ------------------------------------------------ chat e memoria del libro */

let MEM = null;
let chatBusy = false;
let editingRule = null;
const ruleSaved = new Set();

async function loadMem(force) {
  if (!MEM || force) MEM = await api("/api/memory");
  return MEM;
}

// Il pannello destro ha due schede in alto: il paragrafo e la memoria.
let sideTab = "para";

function showSideTab(tab) {
  sideTab = tab === "mem" ? "mem" : "para";
  const side = $("#side");
  side.classList.toggle("mem", sideTab === "mem");
  side.querySelectorAll("[data-side]").forEach(b =>
    b.setAttribute("aria-pressed", String(b.dataset.side === sideTab)));
  $("#sidePara").hidden = sideTab !== "para";
  $("#sideMem").hidden = sideTab !== "mem";
  $(".side-body").scrollTop = 0;
  if (sideTab === "mem") renderMem();
}

async function showMem() {
  try {
    await loadMem(!MEM);
  } catch (e) {
    toast(e.message);
    return;
  }
  showSideTab("mem");
  const box = $("#sideMem");
  if (!box) return;
  box.classList.remove("lit");
  void box.offsetWidth;
  box.classList.add("lit");
}

function chatHtml(list) {
  if (!list.length) {
    return `<div class="dempty">Chiedi all’aiutante: risponde e, se serve, cambia il testo.<br>
      Esempio: «Rendi più asciutta la seconda battuta».<br>
      Un nome o un divieto per tutto il libro diventa una regola: la salvi con un clic.</div>`;
  }
  return list.map(m => m.role === "you"
    ? `<div class="msg you"><span class="mw">Tu</span><div class="mt">${esc(m.text)}</div></div>`
    : `<div class="msg ai"><span class="mw">Aiutante</span><div class="mt">${esc(m.text)}</div>
        ${(m.edits && m.edits.length) ? `<div class="mchg${m.held ? " held" : ""}">
          <div class="mh">${m.held ? "Era approvato: sono proposte, non modifiche"
            : m.undone ? "Testo cambiato · annullato" : "Ho cambiato il testo"}</div>
          ${m.edits.map(e => `<div class="me"><span class="mf">${esc(e.from)}</span> → <b>${esc(e.to)}</b>${e.why ? `<span class="mwhy">${esc(e.why)}</span>` : ""}</div>`).join("")}
          ${m.held && V && V.approved ? `<button class="btn small" data-reopen="${esc(m.id)}">↺ Riapri e decidi</button>` : ""}
          ${m.undone || m.held ? "" : `<button class="btn small" data-undo="${esc(m.id)}">↺ Annulla</button>`}
        </div>` : ""}
        ${m.rule ? `<div class="mrule">
          <div><b>Regola per il libro</b><div>${esc(m.rule.text)}</div>
          ${m.rule.avoid ? `<div class="ra">Da non usare: «${esc(m.rule.avoid)}»</div>` : ""}</div>
          ${ruleSaved.has(m.id) ? `<span class="tag">salvata</span>`
            : `<button class="btn small primary" data-saverule="${esc(m.id)}">✓ Salva in memoria</button>`}
        </div>` : ""}
      </div>`).join("");
}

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
    <div class="mnote">Le regole valgono per tutto il libro: l’aiutante le legge a ogni paragrafo e a ogni risposta in chat.
    Il controllo «Memoria del libro» segnala le parole vietate.</div>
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

function renderDock() {
  const where = $("#dockWhere");
  if (where) where.textContent = V ? `Paragrafo ${cur}` : "Nessun paragrafo";

  const body = $("#dockBody");
  const foot = $("#dockFoot");

  body.innerHTML = chatHtml((V && V.chat) || [])
    + (chatBusy ? `<div class="dwait"><span class="dotp"></span>L’aiutante scrive…</div>` : "");
  foot.innerHTML = `<textarea class="dock-in" id="chatIn" rows="2" placeholder="Chiedi un suggerimento o una modifica…"></textarea>
    <button class="btn primary" id="chatSend">Invia</button>`;
  const go = foot.querySelector("#chatSend");
  go.disabled = chatBusy || !V;
  go.onclick = sendChat;
  foot.querySelector("#chatIn").addEventListener("keydown", ev => {
    if (ev.key === "Enter" && !ev.shiftKey) { ev.preventDefault(); sendChat(); }
  });
  body.scrollTop = body.scrollHeight;
}

// La memoria del libro si disegna nel pannello destro.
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

async function restoreRule(id) {
  try {
    MEM = await api(`/api/memory/rules/${encodeURIComponent(id)}/restore`, {});
    renderMem();
    toast("Regola rimessa in memoria.");
    await refreshView();
  } catch (e) {
    toast(e.message);
  }
}

async function refreshView() {
  try {
    const d = await api(`/api/paragraphs/${cur}`);
    V = d.paragraph;
    render();
    renderDock();
  } catch (e) {
    toast(e.message);
  }
}

async function sendChat() {
  const box = $("#chatIn");
  if (!box || chatBusy || !V) return;
  const msg = box.value.trim();
  if (msg.length < 2) { toast("Scrivi un messaggio."); return; }
  chatBusy = true;
  V.chat = [...(V.chat || []), { id: `tmp-${Date.now()}`, role: "you", text: msg, edits: [] }];
  box.value = "";
  renderDock();
  try {
    const d = await api(`/api/paragraphs/${cur}/chat`, { message: msg });
    V = d.paragraph;
    await refresh();
    render();
  } catch (e) {
    toast(e.message);
    try {
      const d = await api(`/api/paragraphs/${cur}`);
      V = d.paragraph;
    } catch {}
    render();
  } finally {
    chatBusy = false;
    renderDock();
  }
}

async function undoChat(msgId) {
  try {
    const d = await api(`/api/paragraphs/${cur}/chat/${encodeURIComponent(msgId)}/undo`, {});
    V = d.paragraph;
    await refresh();
    render();
    renderDock();
    toast("Testo riportato come prima.");
  } catch (e) {
    toast(e.message);
  }
}

async function saveRuleFromChat(msgId) {
  const m = ((V && V.chat) || []).find(x => x.id === msgId);
  if (!m || !m.rule) return;
  try {
    MEM = await api("/api/memory/rules", { text: m.rule.text, avoid: m.rule.avoid });
    ruleSaved.add(msgId);
    renderDock();
    renderMem();
    toast("Regola salvata: vale per tutto il libro.");
    await refreshView();
  } catch (e) {
    toast(e.message);
  }
}

async function addRule() {
  const text = $("#newRule").value.trim();
  const avoid = $("#newAvoid").value.trim();
  if (text.length < 3) { toast("Scrivi la regola."); return; }
  try {
    MEM = await api("/api/memory/rules", { text, avoid });
    renderMem();
    toast("Regola salvata: vale per tutto il libro.");
    await refreshView();
  } catch (e) {
    toast(e.message);
  }
}

async function saveRuleEdit(id) {
  const text = $("#erText").value.trim();
  const avoid = $("#erAvoid").value.trim();
  try {
    MEM = await api(`/api/memory/rules/${encodeURIComponent(id)}`, { text, avoid });
    editingRule = null;
    renderMem();
    toast("Regola aggiornata.");
    await refreshView();
  } catch (e) {
    toast(e.message);
  }
}

async function deleteRule(id) {
  if (!confirm("Elimino questa regola dal libro?")) return;
  try {
    MEM = await api(`/api/memory/rules/${encodeURIComponent(id)}`, { action: "delete" });
    renderMem();
    toast("Regola eliminata.");
    await refreshView();
  } catch (e) {
    toast(e.message);
  }
}

$("#dockBody").addEventListener("click", ev => {
  const u = ev.target.closest("[data-undo]");
  const s = ev.target.closest("[data-saverule]");
  const r = ev.target.closest("[data-reopen]");
  if (u) { undoChat(u.dataset.undo); return; }
  if (s) { saveRuleFromChat(s.dataset.saverule); return; }
  if (r) { reopenFromChat(); return; }
});

/** Le proposte della chat su un paragrafo approvato si decidono dopo la
 *  riapertura. Il traduttore la chiede dal messaggio, con un clic. */
async function reopenFromChat() {
  const d = await act(`/api/paragraphs/${cur}/reopen`, {});
  if (!d) return;
  render();
  renderDock();
  toast("Paragrafo riaperto. Ora puoi accettare o rifiutare le proposte.");
}

$("#chatBtn").onclick = () => {
  const dock = $("#dock");
  if (dock.classList.contains("min")) setDockW(savedDockW() || DOCK_MIN);
  const box = $("#chatIn");
  if (box) box.focus();
};
$("#memBtn").onclick = () => showMem();
$("#side").querySelectorAll("[data-side]").forEach(b =>
  b.onclick = () => showSideTab(b.dataset.side));

// Larghezza della chat: la maniglia a sinistra la allarga e la stringe.
const DOCK_MIN = 290;
const DOCK_MAX_SHARE = 0.62;
const RAIL_W = 236, SIDE_W = 300, CENTER_MIN = 380;
let dockDragX = 0, dockDragW = 0, dockDragging = false;

// Il centro deve restare leggibile: massimo 62% della finestra e spazio per i testi.
function dockMaxW() {
  const room = innerWidth - RAIL_W - SIDE_W - CENTER_MIN;
  return Math.max(DOCK_MIN, Math.min(Math.round(innerWidth * DOCK_MAX_SHARE), room));
}

function setDockW(w) {
  const dock = $("#dock");
  dock.classList.remove("min");
  dock.style.width = `${Math.min(dockMaxW(), Math.max(DOCK_MIN, Math.round(w)))}px`;
}

function savedDockW() {
  const w = Number(localStorage.getItem("ct.dockW"));
  return Number.isFinite(w) && w >= DOCK_MIN ? w : 0;
}

function forgetDockW() {
  if (innerWidth <= 900) { const dock = $("#dock"); dock.classList.remove("min"); dock.style.width = ""; }
}

const grip = $("#dockGrip");
if (grip) {
  grip.addEventListener("pointerdown", ev => {
    if (ev.button) return;
    ev.preventDefault();
    const dock = $("#dock");
    if (dock.classList.contains("min")) setDockW(savedDockW() || DOCK_MIN);
    dockDragX = ev.clientX;
    dockDragW = dock.getBoundingClientRect().width;
    dockDragging = true;
    try { grip.setPointerCapture(ev.pointerId); } catch { /* il trascinamento funziona anche senza */ }
  });
  grip.addEventListener("pointermove", ev => {
    if (!dockDragging) return;
    setDockW(dockDragW - (ev.clientX - dockDragX));
  });
  const endDrag = ev => {
    if (!dockDragging) return;
    dockDragging = false;
    try { if (grip.hasPointerCapture(ev.pointerId)) grip.releasePointerCapture(ev.pointerId); } catch { /* nulla da rilasciare */ }
    localStorage.setItem("ct.dockW", String(Math.round($("#dock").getBoundingClientRect().width)));
  };
  grip.addEventListener("pointerup", endDrag);
  grip.addEventListener("pointercancel", endDrag);
  grip.addEventListener("dblclick", () => {
    const dock = $("#dock");
    if (dock.classList.contains("min")) setDockW(savedDockW() || DOCK_MIN);
    else {
      localStorage.setItem("ct.dockW", String(Math.round(dock.getBoundingClientRect().width)));
      dock.style.width = "";
      dock.classList.add("min");
    }
  });
  grip.addEventListener("keydown", ev => {
    if (ev.key !== "ArrowLeft" && ev.key !== "ArrowRight") return;
    ev.preventDefault();
    const dock = $("#dock");
    const w = (dock.classList.contains("min") ? 46 : dock.getBoundingClientRect().width)
      + (ev.key === "ArrowLeft" ? 24 : -24);
    setDockW(w);
    if (!dock.classList.contains("min")) localStorage.setItem("ct.dockW", String(Math.round(dock.getBoundingClientRect().width)));
  });
  if (savedDockW() && innerWidth > 900) setDockW(savedDockW());
  addEventListener("resize", forgetDockW);
}

// Con la chat chiusa, un clic sulla testata la riapre.
$("#dock").querySelector(".dock-head").addEventListener("click", () => {
  const dock = $("#dock");
  if (dock.classList.contains("min")) setDockW(savedDockW() || DOCK_MIN);
});

document.addEventListener("keydown", ev => {
  if (ev.key === "Escape") { closePop(); closeSheet(); closeSelBar(); }
});

boot();
