"use strict";

const $ = (s, r = document) => r.querySelector(s);
const esc = s => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const STATUS = { empty: "Vuoto", draft: "Bozza", ready: "Pronto", handed: "Consegnato", approved: "Approvato" };
const PILL = { empty: "todo", draft: "draft", ready: "ready", handed: "handed", approved: "approved" };
const KIND = { letterale: "letterale", idiomatico: "idiomatico", voce: "voce" };

let P = null;
let V = null;
let cur = 1;
let openRow = null;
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
      toast("Nessun paragrafo. Apri «Struttura» e importa un testo.");
      return;
    }
    cur = id;
    renderTop();
    renderTree();
    await select(cur);
  } catch (e) {
    toast(e.message);
  }
}

async function select(id) {
  cur = id;
  openRow = null;
  closePop();
  try {
    const d = await api(`/api/paragraphs/${id}`);
    V = d.paragraph;
    render();
  } catch (e) {
    toast(e.message);
    return;
  }
  // L'aiutante parte da solo dopo la scelta del paragrafo.
  if (V.canAsk) await runAsk(id, false);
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
  renderHelpers();
  renderInteg();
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
    const attr = s.pend && s.ids ? ` data-ids="${s.ids.join(",")}"` : "";
    return `<span class="${cls.join(" ")}"${attr}>${esc(s.t)}</span>`;
  }).join("");
}

function previewHtml(v) {
  return v.segs.map(s => {
    if (!s.src) return esc(s.t);
    return `<span class="w ${P.helpers[s.src].cls}">${esc(s.t)}</span>`;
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

  const ap = $("#apText");
  ap.innerHTML = V.text ? segsHtml(V) : "";
  ap.dataset.ph = asking
    ? "L’aiutante sta scrivendo la prima versione…"
    : "L’aiutante scrive quando apri il paragrafo. Puoi anche scrivere qui.";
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

function renderHelpers() {
  const rows = $("#rows");
  const pend = V.edits.filter(e => e.st === "pend");
  const meta = asking ? { st: "busy", txt: "sta scrivendo…" }
    : !V.text ? { st: "", txt: "attende" }
    : pend.length ? { st: "busy", txt: `${pend.length} ${pend.length === 1 ? "aperta" : "aperte"}` }
      : { st: "fatto", txt: "fatto" };

  rows.innerHTML = "";
  const b = document.createElement("button");
  b.className = `crow ${meta.st}`;
  b.style.setProperty("--c", P.helpers.ai.color);
  b.setAttribute("aria-expanded", openRow === "ai" ? "true" : "false");
  b.innerHTML = `<span class="n">1</span><span class="dot"></span>
    <span class="nm">${esc(P.helpers.ai.name)}</span><span class="st">${esc(meta.txt)}</span>`;
  b.onclick = () => { openRow = openRow === "ai" ? null : "ai"; renderHelpers(); };
  rows.appendChild(b);

  if (openRow === "ai") {
    const d = document.createElement("div");
    d.className = "rowdet";
    d.innerHTML = `<p>Scrive la prima versione e propone modifiche da tre angoli: letterale, idiomatico, voce dell’autore.</p>`
      + (V.edits.length
        ? V.edits.map(item).join("")
        : `<p>${asking ? "Sto scrivendo…"
          : V.text ? "Nessuna proposta aperta. Usa «Chiedi di nuovo» per altre proposte."
            : "Appena apri il paragrafo, scrive la prima versione."}</p>`)
      + notesHtml();
    rows.appendChild(d);
  }

  const acc = V.edits.filter(e => e.st === "acc").length;
  $("#credits").innerHTML = `<b>Crediti del paragrafo</b>
    <div class="cr"><i style="--c:${P.helpers.ai.color}"></i>Aiutante ${V.text ? 1 + acc : 0}</div>
    <div style="margin-top:6px">${V.open ? `${V.open} ${V.open === 1 ? "proposta aperta" : "proposte aperte"}` : "Nessuna proposta aperta"}</div>`;
}

const LABEL = { pend: "aperta", acc: "accettata", rej: "rifiutata", sup: "superata" };

function item(e) {
  return `<div class="pitem ${e.st === "acc" ? "ok" : e.st === "rej" || e.st === "sup" ? "no" : ""}">
    <div class="pt"><b>${esc(e.from)}</b> → <b>${esc(e.to)}</b></div>
    <div class="pw2"><span class="tag">${KIND[e.kind] || "idiomatico"}</span> ${esc(e.why || "")}</div>
    ${e.warn ? `<div class="warn">! ${esc(e.warn)}</div>` : ""}
    <div class="pr">${e.st === "pend"
      ? `<button class="btn small okb" data-acc="${e.id}" ${e.warn ? "disabled" : ""}>✓ Accetta</button><button class="btn small" data-rej="${e.id}">✕ Rifiuta</button>`
      : `<span class="tag">${LABEL[e.st]}</span>`}</div>
  </div>`;
}

const NST = { pend: "proposta", info: "risposta", app: "applicata", no: "ignorata" };

function notesHtml() {
  const list = (V.notes || []).filter(n => n.answer);
  if (!list.length) return "";
  return `<div class="nlist"><div class="sh-lbl">Domande sul testo</div>`
    + list.slice().reverse().slice(0, 6).map(n => `<div class="nitem">
      <div class="nq"><b>«${esc(n.selection)}»</b> ${esc(n.question || "")}</div>
      <div class="na">${esc(n.answer)}</div>
      ${n.from ? `<div class="npp"><div class="pt">${esc(n.from)} → <b>${esc(n.to)}</b></div>
        ${n.st === "pend" ? `<button class="btn small okb" data-note-acc="${n.id}">✓ Applica</button>
          <button class="btn small" data-note-rej="${n.id}">✕ Ignora</button>`
          : `<span class="nst">${NST[n.st] || n.st}</span>`}</div>` : ""}
    </div>`).join("") + `</div>`;
}

$("#rows").addEventListener("click", ev => {
  const a = ev.target.closest("[data-acc]");
  const r = ev.target.closest("[data-rej]");
  const na = ev.target.closest("[data-note-acc]");
  const nr = ev.target.closest("[data-note-rej]");
  if (a) decideEdit(a.dataset.acc, "accept");
  if (r) decideEdit(r.dataset.rej, "reject");
  if (na) noteAct(na.dataset.noteAcc, "apply");
  if (nr) noteAct(nr.dataset.noteRej, "dismiss");
});

async function noteAct(noteId, move) {
  const d = await act(`/api/paragraphs/${cur}/note`, { noteId, action: move });
  if (!d) return;
  render();
  toast(move === "apply" ? "Proposta applicata." : "Proposta ignorata.");
}

/* ------------------------------------------------------------ integrazione */

function renderInteg() {
  const pill = $("#apPill");
  pill.textContent = STATUS[V.status] || "Vuoto";
  pill.className = `pill ${PILL[V.status] || "todo"}`;

  const checks = V.checks || [];
  $("#integBody").innerHTML = `
    <div class="iprev ${V.handed ? "handed" : ""}">
      <div class="ih">Cosa arriva all’editor</div>
      <div class="it">${V.text ? previewHtml(V) : ""}</div>
      <div class="if">${V.handed
        ? "Consegnato al traduttore."
        : "Anteprima con le sole scelte accettate."}</div>
    </div>
    ${checks.map(c => `<div class="icheck ${c.ok ? "ok" : "no"}"><i>${c.ok ? "✓" : "!"}</i>
      <div><b>${esc(c.label)}</b><span>${esc(c.detail)}</span></div></div>`).join("")}
    <div class="istat">
      <span>${V.open} ${V.open === 1 ? "aperta" : "aperte"}</span>
      <span>${V.words} parole</span>
    </div>`;

  const foot = $("#integFoot");
  if (V.approved) {
    foot.innerHTML = `<span class="h2">Paragrafo approvato. La sequenza è finita.</span>`;
  } else if (V.handed) {
    foot.innerHTML = `<button class="btn small primary" id="approveBtn">✓ Approva il paragrafo</button>
      <button class="btn small" id="reopenBtn">Riapri le decisioni</button>`;
    $("#approveBtn").onclick = approvePara;
    $("#reopenBtn").onclick = () => handoffAct("reopen");
  } else {
    const block = V.open > 0;
    foot.innerHTML = `<button class="btn small primary" id="handoffBtn" ${block || !V.text ? "disabled" : ""}>✓ Passa all’editor</button>
      <span class="h2">${!V.text ? "Prima serve un testo."
        : block ? "Prima chiudi i punti qui sopra."
          : "Primo passo: il paragrafo esce dagli aiutanti."}</span>`;
    if (!block && V.text) $("#handoffBtn").onclick = () => handoffAct("handoff");
  }
}

/* ------------------------------------------------------------ scheda parola */

function openPop(ids, anchor) {
  const edits = ids.map(id => V.openEdits.find(e => e.id === id)).filter(Boolean);
  if (!edits.length) return;
  const pop = $("#pop");
  pop.innerHTML = `<button class="px" aria-label="Chiudi">✕</button>
    <div class="ph"><i style="--c:${P.helpers.ai.color}"></i>${esc(P.helpers.ai.short)}
      <span class="tag">${edits.length} ${edits.length === 1 ? "proposta" : "proposte"}</span></div>
    <div class="pw">«${esc(edits[0].from)}»</div>
    ${edits.map(e => `<div class="prop">
      <div class="av" style="--c:${P.helpers[e.h].color}">${P.helpers[e.h].sign}</div>
      <div>
        <div class="pn">${esc(P.helpers[e.h].name)} <span class="tag">${KIND[e.kind] || "idiomatico"}</span></div>
        <div class="pt">${esc(e.to)}</div>
        <div class="pw2">${esc(e.why || "")}</div>
        ${e.warn ? `<div class="warn">! ${esc(e.warn)}</div>` : ""}
        <div class="pr">
          <button class="btn small okb" data-acc="${e.id}" ${e.warn ? "disabled" : ""}>✓ Accetta</button>
          <button class="btn small" data-rej="${e.id}">✕ Rifiuta</button>
        </div>
      </div></div>`).join("")}
    <div class="pf">Solo il tuo clic cambia il testo.</div>`;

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
  toast(action === "accept" ? "Scelta accettata." : "Proposta rifiutata.");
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

$("#apText").addEventListener("click", ev => {
  const span = ev.target.closest("[data-ids]");
  if (!span || !span.dataset.ids) return;
  openPop(span.dataset.ids.split(","), span);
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
  toast("Paragrafo riportato all’inizio.");
  if (V.canAsk) await runAsk(cur, false);
};

document.addEventListener("click", ev => {
  const pop = $("#pop");
  if (!pop.classList.contains("on")) return;
  if (pop.contains(ev.target) || ev.target.closest("[data-ids]")) return;
  closePop();
});

document.addEventListener("keydown", ev => {
  if (ev.key === "Escape") { closePop(); closeSheet(); closeSelBar(); }
});

boot();
