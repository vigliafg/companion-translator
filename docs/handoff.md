# Handoff — Companion Translator

Data: 13 dicembre 2026. Versione: 0.2.0. Ramo: `capitoli`.
Repository: `vigliafg/companion-translator`.

## 1. Cos'è

Un'app web in italiano che assiste un traduttore umano. L'aiutante propone, il
traduttore decide.

**L'unità di traduzione è il capitolo**, non il paragrafo. Il browser della
struttura mostra capitoli e sottocapitoli, uno alla volta. Aprire un capitolo
mostra l'originale a sinistra e la traduzione a destra; la traduzione parte con
«Traduci il capitolo» (da sola solo per il prossimo capitolo in ordine, quando
il libro è già iniziato).

Il lavoro di un capitolo:

```
Importo il libro → scelgo il capitolo → traduco
  → accetto / rifiuto le proposte, correggo a mano, chiedo in chat
  → «Chiudi la revisione» (il capitolo va nelle bozze)
  → nelle Bozze leggo di seguito, correggo, «Approva il capitolo»
```

Il testo si cambia con il clic del traduttore; l'unica eccezione è la chat, che
applica la modifica chiesta e offre «Annulla».

## 2. Dove siamo

Funziona con un modello vero (OpenRouter, `openai/gpt-4o-mini`) e con il
provider demo. Prove automatiche:

- `npm test` → **41/41** (`test/store.test.mjs`, il server).
- `npm run test:e2e` → **30/30** (`test/app.e2e.mjs`, l'interfaccia in Chrome
  headless).

Entrambe lavorano su una copia di `server/`, `web/` e `data/` in `/tmp`, con il
provider demo. Il libro vero non viene toccato.

## 3. Avvio

```bash
cd companion-translatator      # attenzione: con la doppia "t"
npm install                     # una volta: serve solo alla prova E2E
npm start                       # http://127.0.0.1:8787
```

`.env` (non versionato):

```env
OPENAI_API_KEY=...
OPENAI_BASE_URL=https://openrouter.ai/api/v1
OPENAI_MODEL=openai/gpt-4o-mini
PORT=8787
```

Demo senza rete e senza chiave: `AI_PROVIDER=stub npm start`. Il demo copre i
paragrafi 3, 4 e 5 e inventa un testo per gli altri.

### Trappole dell'ambiente

- Esistono due cartelle: `companion-translatator` (quella vera) e
  `companion-translator` (vecchia). Lavorare sempre nella prima.
- La shell esporta `PORT=0`. Un avvio nella cartella sbagliata stampa
  `http://127.0.0.1:0 · provider: stub`.
- Non usare `pkill -f "node server/index.mjs"`: fermare il server con il suo PID.
- `.env`, `data/state.json`, `data/document.json` e `data/backups/` non sono
  versionati.

## 4. Come è fatto

```
server/index.mjs      server HTTP, API, file statici, lettura del .env
server/store.mjs      stato, paragrafi, capitoli, cronologie, bozze, regole
server/ai.mjs         impostazioni del modello, analisi della struttura
server/chapter-ai.mjs traduzione del capitolo (titolo, proposte, taglio) e chat
server/checks.mjs     controlli: glossario, ripetizioni, lunghezza
server/document.mjs   blocchi, candidati titolo, albero dei capitoli
server/docx.mjs       lettura .docx con node:zlib, senza dipendenze
server/text.mjs       citazioni con « », prima versione
web/                  interfaccia: index.html, app.js, style.css
data/project.json     testo di partenza (Alice), glossario, dati demo
test/                 store.test.mjs (server), app.e2e.mjs (interfaccia)
```

Nessuna dipendenza di runtime. L'unica devDependency è `playwright-core`, con il
Chrome di sistema.

## 5. Scelte importanti (da non rompere)

- **Unità = nodo dell'albero.** Un capitolo comprende i paragrafi dei suoi
  sottocapitoli; un sottocapitolo solo i suoi.
- **Lo stato del capitolo si calcola dai paragrafi**, non si salva:
  vuoto → parziale → in revisione → pronto → nelle bozze → approvato.
  Una sola verità, niente flag che si contraddicono.
- **Una chiamata al modello per capitolo.** Ritorna titolo, testi per id e
  proposte con l'id del paragrafo. Se l'originale supera 6.000 caratteri si
  taglia in massimo 3 pezzi, solo fra paragrafi. Massimo 3 proposte per
  paragrafo e 10 per capitolo.
- **«Chiudi la revisione» si blocca** con proposte aperte o paragrafi vuoti, e
  dice perché. «Rifiuta tutte» chiude tutto in un clic.
- **Una proposta resa impossibile da una correzione a mano diventa
  «superata»** e non blocca più.
- **Il testo già tradotto non si sovrascrive**: una nuova traduzione propone
  modifiche su quel testo.
- **«Traduci di nuovo» solo fino a «Pronto»**: dalle bozze in poi prima si
  riapre la revisione.
- **Due cronologie.** Le azioni del capitolo (traduzione, chiusura,
  approvazione, chat) stanno in una voce sola con lo snapshot di tutti i
  paragrafi: un «Annulla» rimette il capitolo intero. Le decisioni su una
  proposta usano la cronologia del paragrafo.
- **Una correzione a mano toglie l'✓**, in Lavoro e nelle Bozze. Undo del
  paragrafo rimette testo e approvazione.
- **Salvataggio su disco a ogni azione**, con 300 ms di attesa. Alla chiusura
  del processo si salva subito.
- **La chat vede la selezione, il paragrafo e i vicini**; tutto il capitolo
  solo se lo chiede il traduttore o se il capitolo è corto. Fino a 3
  sostituzioni per risposta, ognuna con il paragrafo.
- **Titoli tradotti dal modello**, correggibili a mano; se mancano resta
  l'originale.
- Copie di sicurezza, glossario e regole del libro restano come prima.

## 6. Test

```bash
npm test          # 41 controlli del server
npm run test:e2e  # 30 controlli sull'interfaccia vera
```

- `test/store.test.mjs`: traduzione del capitolo, stati calcolati, blocco della
  chiusura, rifiuta tutte, bozze e ordine, approvazione finale, correzione che
  toglie l'✓, annulla di capitolo e di paragrafo, proposta superata, chat con
  annulla, titolo, salvataggio su disco.
- `test/app.e2e.mjs`: traduce un capitolo, apre la scheda al passaggio del
  mouse, accetta, rifiuta tutte, chiude la revisione, approva nelle Bozze,
  corregge (l'✓ sparisce), seleziona una parte e la porta in chat, torna al
  lavoro. Controlla anche che la console del browser resti vuota.
- `E2E_PORT` cambia la porta della prova.

## 7. Limiti noti

- Un progetto, un utente, stato su file. Niente login, niente database.
- La traduzione del capitolo è una richiesta sola: su un capitolo molto lungo
  l'attesa è di decine di secondi e non c'è avanzamento paragrafo per paragrafo.
- Il modello può saltare un paragrafo: il capitolo resta «Parziale» e
  «Riprova i mancanti» rifà solo quelli.
- Glossario e regole non bloccano.
- La qualità dell'italiano dipende dal modello.
- Niente `.doc` vecchio, niente `.odt`; `.docx` fino a 25 MB.

## 8. Prossimi passi suggeriti

1. Avanzamento reale durante la traduzione (una chiamata per pezzo, con
   aggiornamento progressivo).
2. Decidere se il glossario debba bloccare la chiusura della revisione.
3. Esportare il libro approvato (`.docx` o testo).
4. Più progetti, con glossario e regole separati.
5. Evidenziare le differenze fra revisione e bozza approvata.

## 9. API

Capitoli: `GET /api/chapters`, `GET /api/chapters/:node`,
`POST /api/chapters/:node/translate` (accetta `{ids}` per i soli mancanti),
`POST /api/chapters/:node/title`, `/reject-all`, `/handoff`, `/approve`,
`/reopen`, `/undo`, `/redo`.

Chat: `POST /api/chapters/:node/chat` con `{message, selection}`,
`POST /api/chapters/:node/chat/:msgId/undo`.

Bozze: `GET /api/drafts`.

Paragrafi: `GET /api/paragraphs/:id`, `POST /api/paragraphs/:id/edits/:editId`
(`accept` | `reject` | `undo`), `POST /api/paragraphs/:id/text`,
`POST /api/paragraphs/:id/undo`, `POST /api/paragraphs/:id/redo`.

Memoria: `GET /api/memory`, `POST /api/memory/rules`, `POST /api/memory/rules/:id`,
`POST /api/memory/rules/:id/restore`.

Documento: `GET /api/document`, `POST /api/document/import`,
`POST /api/document/docx`, `POST /api/document/analyze`,
`POST /api/document/block`, `POST /api/document/sample`.

Ritirate: `suggest`, `ask`, `note` e la chat per paragrafo.

## 10. Comandi utili

```bash
npm start                                        # server
AI_PROVIDER=stub npm start                       # demo senza chiave
curl -s http://127.0.0.1:8787/api/project        # stato del progetto
curl -s http://127.0.0.1:8787/api/chapters/106   # un capitolo
curl -s -X POST http://127.0.0.1:8787/api/chapters/106/translate \
  -H 'content-type: application/json' -d '{}'    # traduzione del capitolo
```
