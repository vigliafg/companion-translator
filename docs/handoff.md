# Handoff — Companion Translator

Data: 12 dicembre 2026. Versione: 0.1.0.
Repository: `vigliafg/companion-translator`, branch `main`.
Questo documento descrive lo stato attuale. Le note delle versioni precedenti
restano nella storia di git (`git log docs/handoff.md`).

## 1. Cos'è

Un'app web in italiano che assiste un traduttore umano. L'aiutante propone, il
traduttore decide. Solo il clic del traduttore cambia il testo, con una sola
eccezione: nella chat l'aiutante applica la modifica chiesta e il traduttore ha
«Annulla». La chat non tocca un paragrafo approvato: lì le modifiche diventano
proposte aperte.

Il lavoro di un paragrafo passa da: prima versione → proposte → decisioni →
«Passa all'editor» → «Approva il paragrafo». Dopo l'approvazione si può ancora
riaprire il paragrafo e annullare una decisione.

## 2. Dove siamo

L'app funziona con un modello vero (OpenRouter, `openai/gpt-4o-mini`) e con il
provider demo. Le due prove automatiche passano:

- `npm test` → **40/40** (`test/store.test.mjs`, il server).
- `npm run test:e2e` → **23/23** (`test/app.e2e.mjs`, l'interfaccia vera in
  Chrome headless).

La suite end-to-end copre approva, annulla, ripeti, riapri dopo l'approvazione
e annulla la decisione. Lavora su una copia di `server/`, `web/` e `data/` in
`/tmp`, su una porta separata (8799) e con il provider demo: il libro vero non
viene toccato.

Stato del libro su questa macchina (`data/state.json`, non versionato):
paragrafo 1 approvato, nessuna regola del libro. Il server tiene lo stato in
memoria: **fermalo prima di modificare `data/state.json` a mano.**

## 3. Avvio

```bash
cd companion-translatator      # attenzione: con la doppia "t"
npm install                     # una volta: serve solo alla prova E2E
npm start                       # http://127.0.0.1:8787
```

`.env` (non versionato) deve contenere:

```env
OPENAI_API_KEY=...
OPENAI_BASE_URL=https://openrouter.ai/api/v1
OPENAI_MODEL=openai/gpt-4o-mini
PORT=8787
```

Demo senza rete e senza chiave: `AI_PROVIDER=stub npm start`. I paragrafi 3, 4
e 5 hanno proposte pronte.

### Trappole dell'ambiente

- Nel filesystem esistono **due cartelle**: `companion-translatator` (quella
  vera, con `.env`) e `companion-translator` (copia vecchia). Lavorare sempre
  nella prima.
- La shell esporta `PORT=0`. Un avvio nella cartella sbagliata stampa
  `http://127.0.0.1:0 · provider: stub`.
- Non usare `pkill -f "node server/index.mjs"`: fermare il server con il suo PID.
- `.env`, `data/state.json`, `data/document.json` e `data/backups/` non sono
  versionati. Non mettere mai la chiave nel codice, nei commit o nel browser.

## 4. Come è fatto

```
server/index.mjs     server HTTP, API, file statici, lettura del .env
server/store.mjs     stato, testo, cronologia, proposte, consegna, approvazione
server/ai.mjs        prompt e chiamate al modello (prima versione, proposte, domande, chat)
server/checks.mjs    controlli: glossario, ripetizioni, lunghezza
server/document.mjs  blocchi, candidati titolo, albero dei capitoli
server/docx.mjs      lettura .docx con node:zlib, senza dipendenze
server/text.mjs      citazioni con « », pulizia delle stringhe
web/                 interfaccia: index.html, app.js, style.css
data/project.json    testo di partenza (Alice), glossario, dati demo
test/                store.test.mjs (server), app.e2e.mjs (interfaccia)
mockup/              mockup HTML della prima fase, solo riferimento
docs/piano.md        piano tecnico
```

L'app non ha dipendenze di runtime. L'unica devDependency è `playwright-core`,
usata dalla prova end-to-end con il Chrome di sistema (`/usr/bin/google-chrome`,
modificabile con `CHROME_PATH`).

## 5. Scelte importanti (da non rompere)

- **Il centro sono l'originale e il testo tradotto.** Nessun modello scrive nel
  testo senza un clic, salvo la chat (con «Annulla»).
- **Cronologia per paragrafo.** Ogni paragrafo tiene `history` e `future`
  (massimo 20 voci). Una voce è `{at, who, what, snap}`; `snap` è lo stato
  completo prima del cambio. `undo(id)` e `redo(id)` spostano lo stato fra i
  due elenchi. Il Registro nel pannello destro mostra le ultime 8 azioni, con
  chi e a che ora, e un «↶» per tornare a prima di quell'azione.
- **Decidere su un paragrafo approvato lo riapre.** `decide()` e `decideAll()`
  accettano `approved`: la voce di cronologia è «decidi un paragrafo approvato»
  e il paragrafo torna `approved=false, handed=false` **nella stessa azione**,
  così un solo «Annulla» rimette testo e approvazione. La chat offre anche
  «↺ Riapri e decidi» (`POST /reopen`): riapre prima, decide dopo.
- **Una decisione non è definitiva.** `decide(id, editId, "undo")` rimette la
  proposta in attesa. Nella scheda della proposta decisa c'è «↶ Annulla la
  decisione» (`data-undecide`).
- **Le modifiche accettate si fondono nella base.** `compact(e)` chiama
  `absorb()` e mette `e.base` al testo mostrato, ma solo quando non resta
  nessuna proposta aperta. Serve perché una nuova proposta può toccare un pezzo
  già cambiato: senza la fusione la proposta diventava «superata» in silenzio.
- **Niente prima versione automatica.** Aprire un paragrafo non cambia niente.
  Il paragrafo vuoto mostra «✎ Scrivi la prima versione».
- **La prima versione deve essere italiana.** Il server la scarta se ripete
  l'inglese, se è meno della metà delle parole o se è tutta in inglese.
  L'aiutante riprova una volta, poi avvisa e lascia il paragrafo vuoto.
- **Regole del libro.** Stanno in `doc.rules`; vanno in ogni prompt. Una regola
  eliminata va in `doc.rulesTrash` e si ripristina da «Memoria». Un libro nuovo
  parte con la memoria vuota; il glossario resta.
- **Copie di sicurezza.** Prima di sostituire il documento il server salva
  documento e stato in `data/backups/` (ultime 15 copie). Con paragrafi
  approvati la sostituzione chiede una conferma esplicita.
- **Controlli.** Segnalano e non scrivono: non bloccano la consegna, salvo la
  guardia grammaticale che rifiuta una modifica con avviso (409).

## 6. Test

```bash
npm test          # 40 controlli del server
npm run test:e2e  # 23 controlli sull'interfaccia vera
```

- `test/store.test.mjs` importa `store.mjs` da una copia temporanea e prova
  correzione a mano, annulla/ripeti, consegna, approvazione, riapertura,
  proposte, decisioni, chat su paragrafo approvato, regole, ricomincia e limite
  del registro.
- `test/app.e2e.mjs` avvia il server su una copia con stato noto (T1/T2) e
  clicca i pulsanti veri: riapri, consegna, approva, annulla, ripeti, annulla la
  decisione, più il controllo che la console del browser resti vuota.
- `E2E_PORT` cambia la porta della prova end-to-end.

Storico delle prove manuali con il modello vero: chat con modifica applicata in
3 s e stato `Approvato` → `Consegnato`; regola salvata e segnalata dal
controllo; analisi di 6 blocchi con 3 titoli in 1,6 s; proposte su due
paragrafi in 1,8 e 2,7 s.

## 7. Limiti noti

- Un progetto, un utente, stato su file. Niente login, niente database.
- Il glossario e le regole non bloccano: segnalano soltanto.
- La guardia grammaticale è una rete limitata, non un correttore completo: la
  frase va sempre riletta.
- Lo stato vive in memoria nel processo del server.
- La qualità dell'italiano dipende dal modello.
- Niente `.doc` vecchio, niente `.odt`; `.docx` fino a 25 MB.

## 8. Prossimi passi suggeriti

1. Salvare lo stato su disco a ogni azione, così un riavvio non perde il lavoro.
2. Decidere se il glossario debba bloccare la consegna.
3. Esportare il paragrafo approvato verso l'editor esterno.
4. Più progetti, con glossario e regole separati.
5. Confronto parola per parola fra proposta e testo accettato.
6. Un controllo che la suite E2E resti verde in CI (GitHub Actions con Chrome).

## 9. API

`GET /api/project`, `GET /api/paragraphs/:id`,
`POST /api/paragraphs/:id/suggest`, `POST /api/paragraphs/:id/edits/:editId`
(`accept` | `reject` | `undo`), `POST /api/paragraphs/:id/edits/decide-all`,
`POST /api/paragraphs/:id/undo`, `POST /api/paragraphs/:id/redo`,
`POST /api/paragraphs/:id/text`, `POST /api/paragraphs/:id/ask`,
`POST /api/paragraphs/:id/note`, `POST /api/paragraphs/:id/handoff`,
`POST /api/paragraphs/:id/approve`, `POST /api/paragraphs/:id/reopen`,
`POST /api/paragraphs/:id/reset`.

Chat: `POST /api/paragraphs/:id/chat` con `{message}`,
`POST /api/paragraphs/:id/chat/:msgId/undo`.

Memoria: `GET /api/memory`, `POST /api/memory/rules`, `POST /api/memory/rules/:id`,
`POST /api/memory/rules/:id/restore`.

Documento: `GET /api/document`, `POST /api/document/import`,
`POST /api/document/docx`, `POST /api/document/analyze`,
`POST /api/document/block`, `POST /api/document/sample`.

## 10. Comandi utili

```bash
npm start                                        # server
AI_PROVIDER=stub npm start                       # demo senza chiave
curl -s http://127.0.0.1:8787/api/project        # stato del progetto
curl -s -X POST http://127.0.0.1:8787/api/paragraphs/4/suggest \
  -H 'content-type: application/json' -d '{}'    # proposte
```
