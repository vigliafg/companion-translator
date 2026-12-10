"use strict";

const $ = (s, r = document) => r.querySelector(s);
const esc = s => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const STATUS = { empty: "Vuoto", draft: "Bozza", ready: "Pronto", handed: "Consegnato", approved: "Approvato" };
const PILL = { empty: "todo", draft: "draft", ready: "ready", handed: "handed", approved: "approved" };

let P = null;
let V = null;
let cur = 1;
let openRow = null;
let busy = false;
let dcTimer = 0;

async function api(path, body) {
  const opts = body === undefined
    ? {}
    : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) };
  const r = await fetch(path, opts);
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || "Errore del server.");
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

async function boot() {
  try {
    P = await api("/api/project");
    cur = P.paragraphs[0]?.id ?? 1;
    renderTop();
    renderRail();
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
  }
}

function apply(v) {
  V = v;
  const it = P.paragraphs.find(p => p.id === v.id);
  if (it) {
    it.status = v.status;
    it.draft = v.text;
    it.handed = v.handed;
    it.approved = v.approved;
    it.open = v.open;
  }
}

async function act(path, body = {}) {
  try {
    const d = await api(path, body);
    if (d.paragraph) apply(d.paragraph);
    return d;
  } catch (e) {
    toast(e.message);
    return null;
  }
}

/* ------------------------------------------------------------ vista */

function render() {
  renderTop();
  renderRail();
  renderCenter();
  renderHelpers();
  renderInteg();
}

function renderTop() {
  $("#docTitle").textContent = P.title;
  $("#langs").innerHTML = `<b>${esc(P.from)}</b> → <b>${esc(P.to)}</b>`;
  $("#prov").textContent = P.provider === "stub" ? "demo" : P.provider;
  updateProgress();
}

function updateProgress() {
  const total = P.paragraphs.length;
  const done = P.paragraphs.filter(p => p.approved).length;
  $("#progTxt").innerHTML = `<b>${done}</b>/${total}`;
  $("#progFill").style.width = total ? `${(done / total) * 100}%` : "0%";
}

function renderRail() {
  const list = $("#railList");
  list.innerHTML = "";
  $("#railN").textContent = P.paragraphs.length;
  for (const p of P.paragraphs) {
    const b = document.createElement("button");
    b.className = "seg";
    b.setAttribute("aria-current", p.id === cur ? "true" : "false");
    const st = p.approved ? "approved" : p.handed ? "handed" : p.status === "draft" ? "draft" : "";
    b.innerHTML = `<span class="i">${String(p.id).padStart(2, "0")}</span>
      <span class="snip">${esc(p.source.slice(0, 80))}${p.source.length > 80 ? "…" : ""}</span>
      <span class="st ${st}"></span>`;
    b.onclick = () => select(p.id);
    list.appendChild(b);
  }
}

function segsHtml(v, badges) {
  return v.segs.map(s => {
    const hs = s.hs || (s.src ? [s.src] : null);
    if (!hs) return esc(s.t);
    const cls = ["w", hs.length > 1 ? "multi" : P.helpers[hs[0]].cls];
    if (s.pend) cls.push("pend");
    const badge = badges && s.pend && hs.length > 1 ? `<span class="cnt">${hs.length}</span>` : "";
    const attr = s.pend && s.ids ? ` data-ids="${s.ids.join(",")}"` : "";
    return `<span class="${cls.join(" ")}"${attr}>${esc(s.t)}${badge}</span>`;
  }).join("");
}

function previewHtml(v) {
  return v.segs.map(s => {
    if (!s.src) return esc(s.t);
    return `<span class="w ${P.helpers[s.src].cls}">${esc(s.t)}</span>`;
  }).join("");
}

function renderCenter() {
  const p = P.paragraphs.find(x => x.id === cur);
  $("#srcText").innerHTML = p.source.split("\n").map(t => `<p>${esc(t)}</p>`).join("");
  $("#srcMeta").textContent = `par. ${p.id} · ${p.source.trim().split(/\s+/).length} parole`;
  $("#apMeta").textContent = `${V.words} parole${V.manual ? " · toccato da te" : ""}`;

  const ap = $("#apText");
  ap.innerHTML = V.text ? segsHtml(V, true) : "";
  ap.dataset.ph = "Nessun testo. Chiedi agli aiutanti, oppure scrivi qui.";
  ap.setAttribute("contenteditable", V.handed || V.approved ? "false" : "true");

  $("#apNote").textContent = V.approved
    ? "Approvato. I colori restano come firma."
    : V.handed
      ? "È nell’editor: l’approvazione è a destra."
      : "Scrivi qui: salvo quando esci dalla casella.";

  const counts = { voce: 0, term: 0, lett: 0, scritt: 0 };
  V.segs.forEach(s => { if (s.src) counts[s.src] = (counts[s.src] || 0) + 1; });
  $("#legend").innerHTML = ["voce", "term", "lett", "scritt"].map(h => {
    const n = counts[h] || 0;
    return `<span class="lg ${n ? "" : "off"}" style="--c:${P.helpers[h].color}"><i></i>${esc(P.helpers[h].short)}${n ? ` ${n}` : ""}</span>`;
  }).join("") + `<span class="note" style="margin-left:auto">ogni colore è una firma</span>`;
}

function renderHelpers() {
  const rows = $("#rows");
  rows.innerHTML = "";
  const pend = h => V.edits.filter(e => e.h === h && e.st === "pend").length;
  const meta = {
    voce: V.text ? { st: "fatto", txt: "fatto" } : { st: "", txt: "spento" },
    scritt: !V.writer ? { st: "", txt: "pronto" }
      : V.writer.st === "pend" ? { st: "busy", txt: "1 proposta" }
        : { st: "fatto", txt: V.writer.st === "acc" ? "usato" : "rifiutato" },
    term: pend("term") ? { st: "busy", txt: `${pend("term")} aperta` } : { st: "fatto", txt: "fatto" },
    lett: pend("lett") ? { st: "busy", txt: `${pend("lett")} aperta` } : { st: "fatto", txt: "fatto" }
  };

  ["voce", "scritt", "term", "lett"].forEach((h, i) => {
    const m = meta[h];
    const b = document.createElement("button");
    b.className = `crow ${m.st}`;
    b.setAttribute("aria-expanded", openRow === h ? "true" : "false");
    b.style.setProperty("--c", P.helpers[h].color);
    b.innerHTML = `<span class="n">${i + 1}</span><span class="dot"></span>
      <span class="nm">${esc(P.helpers[h].name)}</span><span class="st">${esc(m.txt)}</span>`;
    b.onclick = () => { openRow = openRow === h ? null : h; renderHelpers(); };
    rows.appendChild(b);
    if (openRow === h) rows.appendChild(detail(h));
  });

  if (openRow === "scritt") {
    const ok = rows.querySelector("#wOk");
    if (ok) {
      ok.onclick = () => writerAct("accept");
      rows.querySelector("#wNo").onclick = () => writerAct("reject");
    }
  }

  $("#credits").innerHTML = `<b>Crediti del paragrafo</b>
    <div class="cr"><i style="--c:${P.helpers.voce.color}"></i>Voce ${V.text ? "1" : "0"}</div>
    <div class="cr"><i style="--c:${P.helpers.term.color}"></i>Terminologo ${V.edits.filter(e => e.h === "term" && e.st === "acc").length}</div>
    <div class="cr"><i style="--c:${P.helpers.lett.color}"></i>Lettore ${V.edits.filter(e => e.h === "lett" && e.st === "acc").length}</div>
    <div class="cr"><i style="--c:${P.helpers.scritt.color}"></i>Scrittore ${V.writer && V.writer.st === "acc" ? "1" : "0"}</div>
    <div style="margin-top:6px">${V.open ? `${V.open} ${V.open === 1 ? "proposta aperta" : "proposte aperte"}` : "Nessuna proposta aperta"}</div>`;
}

const LABEL = { pend: "aperta", acc: "accettata", rej: "rifiutata", sup: "superata" };

function item(e) {
  return `<div class="pitem ${e.st === "acc" ? "ok" : e.st === "rej" || e.st === "sup" ? "no" : ""}">
    <div class="pt"><b>${esc(e.from)}</b> → <b>${esc(e.to)}</b></div>
    <div class="pw2">${esc(e.why || "")}</div>
    <div class="pr">${e.st === "pend"
      ? `<button class="btn small okb" data-ok="${e.id}">✓ Accetta</button><button class="btn small" data-no="${e.id}">✕ Rifiuta</button>`
      : `<span class="tag">${LABEL[e.st]}</span>`}</div>
  </div>`;
}

function detail(h) {
  const d = document.createElement("div");
  d.className = "rowdet";
  if (h === "voce") {
    d.innerHTML = `<p>La Voce lavora per prima: scrive la stesura che gli altri aiutanti leggono.</p>
      <p>${V.text ? "Ha scritto questo paragrafo." : "Non ha ancora scritto: usa «Chiedi agli aiutanti»."}</p>`;
    return d;
  }
  if (h === "scritt") {
    if (!V.writer) { d.innerHTML = "<p>Non ha ancora proposto un paragrafo.</p>"; return d; }
    d.innerHTML = `<div class="pitem ${V.writer.st === "acc" ? "ok" : V.writer.st === "rej" || V.writer.st === "sup" ? "no" : ""}">
      <div class="pt">Paragrafo intero</div>
      <div class="pw2">${esc(V.writer.text)}</div>
      ${V.writer.why ? `<div class="pw2" style="margin-top:4px"><i>${esc(V.writer.why)}</i></div>` : ""}
      <div class="pr">${V.writer.st === "pend"
        ? `<button class="btn small okb" id="wOk">✓ Usa il paragrafo</button><button class="btn small" id="wNo">✕ Rifiuta qui</button>`
        : `<span class="tag">${{ acc: "usato", rej: "rifiutato", sup: "superato" }[V.writer.st] || "aperto"}</span>`}</div>
    </div>`;
    return d;
  }
  const list = V.edits.filter(e => e.h === h);
  d.innerHTML = list.length ? list.map(item).join("") : "<p>Nessuna proposta da questo aiutante.</p>";
  return d;
}

function renderInteg() {
  const pill = $("#apPill");
  pill.textContent = STATUS[V.status] || "Vuoto";
  pill.className = `pill ${PILL[V.status] || "todo"}`;

  const body = $("#integBody");
  const checks = V.checks || [];
  body.innerHTML = `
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
      <span>${V.shared} ${V.shared === 1 ? "condivisa" : "condivise"}</span>
      <span>${V.words} parole</span>
    </div>`;

  const foot = $("#integFoot");
  if (V.approved) {
    foot.innerHTML = `<span class="h2">Paragrafo approvato. La sequenza è finita.</span>`;
  } else if (V.handed) {
    foot.innerHTML = `<button class="btn small primary" id="approveBtn">✓ Approva il paragrafo</button>
      <button class="btn small" id="reopenBtn">Riapri le decisioni</button>`;
    $("#approveBtn").onclick = () => approvePara();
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
  const hs = [...new Set(edits.map(e => e.h))];
  pop.innerHTML = `<button class="px" aria-label="Chiudi">✕</button>
    <div class="ph">${hs.map(h => `<i style="--c:${P.helpers[h].color}"></i>${esc(P.helpers[h].short)}`).join(" · ")}
      <span class="tag">${edits.length} ${edits.length === 1 ? "proposta" : "proposte"}</span></div>
    <div class="pw">«${esc(edits[0].from)}»</div>
    ${edits.map(e => `<div class="prop">
      <div class="av" style="--c:${P.helpers[e.h].color}">${P.helpers[e.h].sign}</div>
      <div>
        <div class="pn">${esc(P.helpers[e.h].name)}</div>
        <div class="pt">${esc(e.to)}</div>
        <div class="pw2">${esc(e.why || "")}</div>
        <div class="pr">
          <button class="btn small okb" data-acc="${e.id}">✓ Accetta</button>
          <button class="btn small" data-rej="${e.id}">✕ Rifiuta</button>
        </div>
      </div></div>`).join("")}
    <div class="pf">Accettare un aiutante rende «superato» l’altro. Solo il tuo clic cambia il testo.</div>`;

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

async function writerAct(action) {
  const d = await act(`/api/paragraphs/${cur}/writer`, { action });
  if (!d) return;
  render();
  toast(action === "accept" ? "Paragrafo dello Scrittore in uso." : "Paragrafo rifiutato.");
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
  updateProgress();
  toast("Paragrafo approvato.");
}

async function ask() {
  if (busy) return;
  busy = true;
  const b = $("#askBtn");
  const old = b.textContent;
  b.disabled = true;
  b.textContent = "Sto chiedendo…";
  try {
    const d = await api(`/api/paragraphs/${cur}/suggest`, { method: "idiomatico" });
    apply(d.paragraph);
    render();
    toast(`Proposte da ${d.provider === "demo" ? "demo" : d.provider}.`);
  } catch (e) {
    toast(e.message);
  } finally {
    busy = false;
    b.disabled = false;
    b.textContent = old;
  }
}

/* ------------------------------------------------------------ eventi */

$("#askBtn").onclick = ask;

$("#apText").addEventListener("click", ev => {
  const span = ev.target.closest("[data-ids]");
  if (!span || !span.dataset.ids) return;
  openPop(span.dataset.ids.split(","), span);
});

$("#apText").addEventListener("input", () => {
  if (V.handed || V.approved) return;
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
  renderRail();
  renderHelpers();
  renderInteg();
  renderTop();
  $("#apMeta").textContent = `${V.words} parole · toccato da te`;
}

$("#apText").addEventListener("blur", async () => {
  clearTimeout(dcTimer);
  if (!V.handed && !V.approved) await saveText();
  renderCenter();
});

$("#resetBtn").onclick = async () => {
  if (!confirm("Riporto il paragrafo all’inizio?")) return;
  const d = await act(`/api/paragraphs/${cur}/reset`, {});
  if (!d) return;
  render();
  toast("Paragrafo riportato all’inizio.");
};

document.addEventListener("click", ev => {
  const pop = $("#pop");
  if (!pop.classList.contains("on")) return;
  if (pop.contains(ev.target) || ev.target.closest("[data-ids]")) return;
  closePop();
});

document.addEventListener("keydown", ev => {
  if (ev.key === "Escape") closePop();
});

boot();
