import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

loadEnv();

import * as store from "./store.mjs";
import { checksFor } from "./checks.mjs";
import { analyzeStructure, providerName } from "./ai.mjs";
import { translateChapter, chatChapterAbout } from "./chapter-ai.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const WEB = path.join(ROOT, "web");
const PORT = Number(process.env.PORT || 8787);
const HOST = "127.0.0.1";

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".json": "application/json; charset=utf-8"
};

function loadEnv() {
  const file = path.join(path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."), ".env");
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, "utf8").split("\n")) {
    const s = line.trim();
    if (!s || s.startsWith("#") || !s.includes("=")) continue;
    const i = s.indexOf("=");
    const k = s.slice(0, i).trim();
    const v = s.slice(i + 1).trim().replace(/^["']|["']$/g, "");
    process.env[k] = v;
  }
}

const send = (res, code, data) => {
  const body = JSON.stringify(data);
  res.writeHead(code, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  res.end(body);
};

const view = id => store.view(id, checksFor);

function rawBody(req, max = 25 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", c => {
      size += c.length;
      if (size > max) {
        reject(Object.assign(new Error("Il file è troppo grande: massimo 25 MB."), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

function body(req) {
  return new Promise((resolve, reject) => {
    let raw = "";
    req.on("data", c => {
      raw += c;
      if (raw.length > 300_000) { reject(Object.assign(new Error("Richiesta troppo grande."), { status: 413 })); req.destroy(); }
    });
    req.on("end", () => {
      if (!raw) return resolve({});
      try { resolve(JSON.parse(raw)); }
      catch { reject(Object.assign(new Error("JSON non valido."), { status: 400 })); }
    });
    req.on("error", reject);
  });
}

async function api(req, res, parts) {
  const method = req.method;
  if (parts[1] === "project" && method === "GET") {
    return send(res, 200, {
      ...store.summary(),
      provider: providerName(),
      progress: store.progress()
    });
  }

  if (parts[1] === "document") {
    const what = parts[2];
    if (!what && method === "GET") return send(res, 200, store.documentInfo());
    if (what === "docx" && method === "POST") {
      const q = new URL(req.url, "http://localhost").searchParams;
      const buf = await rawBody(req);
      const out = store.importDocx({
        name: q.get("name") || "Documento .docx",
        buffer: buf,
        force: q.get("force") === "1"
      });
      return send(res, 200, out);
    }
    if (what === "import" && method === "POST") {
      const { name, text, force } = await body(req);
      return send(res, 200, store.importDocument({ name, text, force: force === true }));
    }
    if (what === "analyze" && method === "POST") {
      const info = store.documentInfo();
      const out = await analyzeStructure(info.document.candidates);
      const next = store.applyHeadings(out.headings);
      return send(res, 200, { ...next, found: out.headings.length, provider: out.provider });
    }
    if (what === "block" && method === "POST") {
      return send(res, 200, store.setBlock(await body(req)));
    }
    if (what === "sample" && method === "POST") {
      const { force } = await body(req);
      const out = store.loadSample({ force: force === true });
      return send(res, 200, { ...out, project: { ...store.summary(), provider: providerName(), progress: store.progress() } });
    }
    return send(res, 404, { error: "Percorso non trovato." });
  }

  if (parts[1] === "memory") {
    if (!parts[2] && method === "GET") return send(res, 200, store.memory());
    if (parts[2] === "rules" && !parts[3] && method === "POST") {
      const { text, avoid } = await body(req);
      return send(res, 200, store.addRule({ text, avoid }));
    }
    if (parts[2] === "rules" && parts[3] && parts[4] === "restore" && method === "POST") {
      return send(res, 200, store.restoreRule(parts[3]));
    }
    if (parts[2] === "rules" && parts[3] && method === "POST") {
      const { text, avoid, action } = await body(req);
      if (action === "delete") return send(res, 200, store.deleteRule(parts[3]));
      return send(res, 200, store.updateRule(parts[3], { text, avoid }));
    }
    return send(res, 404, { error: "Percorso non trovato." });
  }

  if (parts[1] === "chapters") {
    const nodeId = Number(parts[2]);
    if (!parts[2] && method === "GET") return send(res, 200, store.chaptersSummary());
    if (!Number.isInteger(nodeId)) return send(res, 404, { error: "Percorso non trovato." });
    const what = parts[3];

    if (!what && method === "GET") return send(res, 200, store.chapterView(nodeId));

    if (what === "translate" && method === "POST") {
      const { ids } = await body(req);
      const current = store.chapterView(nodeId);
      const only = Array.isArray(ids) && ids.length ? ids.map(Number) : null;
      const pick = current.paragraphs.filter(p => !only || only.includes(p.id));
      const info = store.projectInfo();
      const mem = store.memory();
      const out = await translateChapter({
        title: current.titleIt || current.title,
        paragraphs: pick.map(p => {
          const b = info.blocks.find(x => x.id === p.id);
          return { id: p.id, source: b ? b.source || "" : "", base: p.text };
        }),
        glossary: mem.glossary,
        rules: mem.rules
      });
      const saved = store.chapterTranslate(nodeId, out, only);
      return send(res, 200, { ...saved, provider: out.provider });
    }

    if (what === "title" && method === "POST") {
      const { title } = await body(req);
      return send(res, 200, store.setChapterTitle(nodeId, title));
    }
    if (what === "reject-all" && method === "POST") return send(res, 200, store.rejectAllInChapter(nodeId));
    if (what === "handoff" && method === "POST") return send(res, 200, store.chapterHandoff(nodeId));
    if (what === "approve" && method === "POST") return send(res, 200, store.chapterApprove(nodeId));
    if (what === "reopen" && method === "POST") return send(res, 200, store.chapterReopen(nodeId));
    if (what === "undo" && method === "POST") return send(res, 200, store.chapterUndo(nodeId));
    if (what === "redo" && method === "POST") return send(res, 200, store.chapterRedo(nodeId));

    if (what === "chat" && parts[4] && parts[5] === "undo" && method === "POST") {
      return send(res, 200, store.undoChapterChat(nodeId, parts[4]));
    }
    if (what === "chat" && method === "POST") {
      const { message, selection } = await body(req);
      const said = String(message || "").trim().slice(0, 2000);
      if (said.length < 2) return send(res, 400, { error: "Scrivi un messaggio." });
      const current = store.chapterView(nodeId);
      const info = store.projectInfo();
      const mem = store.memory();
      const sel = selection && String(selection.text || "").trim()
        ? {
            text: String(selection.text).slice(0, 400),
            pid: Number(selection.pid),
            where: selection.where === "source" ? "source" : "translation"
          }
        : null;
      const blocks = current.paragraphs.map(p => ({
        id: p.id,
        source: (info.blocks.find(x => x.id === p.id) || {}).source || "",
        text: p.text
      }));
      const history = current.chat.slice(-8).map(m => ({ role: m.role, text: m.text }));
      store.addChapterChatFromTranslator(nodeId, said);
      const out = await chatChapterAbout({
        title: current.titleIt || current.title,
        blocks,
        selection: sel,
        message: said,
        glossary: mem.glossary,
        rules: mem.rules,
        history
      });
      store.addChapterChatFromHelper(nodeId, out);
      return send(res, 200, { ...store.chapterView(nodeId), provider: out.provider });
    }

    return send(res, 404, { error: "Percorso non trovato." });
  }

  if (parts[1] === "drafts" && !parts[2] && method === "GET") {
    return send(res, 200, store.drafts());
  }

  const id = Number(parts[2]);
  if (!Number.isInteger(id)) return send(res, 404, { error: "Percorso non trovato." });
  const action = parts[3];

  if (!action && method === "GET") return send(res, 200, { paragraph: view(id) });

  if (action === "edits" && method === "POST") {
    const { action: act } = await body(req);
    store.decide(id, parts[4], act);
    return send(res, 200, { paragraph: view(id) });
  }

  if (action === "undo" && method === "POST") {
    return send(res, 200, { paragraph: store.undo(id) });
  }
  if (action === "redo" && method === "POST") {
    return send(res, 200, { paragraph: store.redo(id) });
  }

  if (action === "text" && method === "POST") {
    const { text } = await body(req);
    store.setText(id, text);
    return send(res, 200, { paragraph: view(id) });
  }

  return send(res, 404, { error: "Percorso non trovato." });
}

function staticFile(req, res, pathname) {
  const rel = pathname === "/" ? "index.html" : pathname.slice(1);
  const file = path.join(WEB, path.normalize(rel));
  if (!file.startsWith(WEB) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
    return res.end("Non trovato");
  }
  res.writeHead(200, {
    "content-type": TYPES[path.extname(file)] || "application/octet-stream",
    "cache-control": "no-store"
  });
  fs.createReadStream(file).pipe(res);
}

http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://localhost");
  const parts = url.pathname.split("/").filter(Boolean);
  try {
    if (parts[0] === "api") return await api(req, res, parts);
    return staticFile(req, res, url.pathname);
  } catch (err) {
    const status = err.status || 500;
    if (status >= 500) console.error(err);
    send(res, status, { error: err.message || "Errore interno.", code: err.code || null });
  }
}).listen(PORT, HOST, () => {
  console.log(`Companion Translator su http://${HOST}:${PORT} · provider: ${providerName()}`);
});
