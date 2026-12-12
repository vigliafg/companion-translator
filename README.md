# companion-translator

Un compagno AI di supporto ai traduttori umani.

Gli aiutanti propongono. Il traduttore decide, corregge, consegna e approva.
Nessun modello scrive nel testo senza un clic del traduttore, salvo la chat:
qui l'aiutante applica la modifica che gli chiedi e tu puoi annullarla.

## Cosa c'è dentro

- **Un aiutante solo**, colore viola. Scrive la prima versione italiana e
  propone fino a 4 modifiche, ognuna con il suo angolo: `letterale`,
  `idiomatico`, `voce` dell'autore.
- **Scrive quando lo chiedi.** Aprire un paragrafo non cambia niente. Se è
  vuoto premi **Scrivi la prima versione**; per le modifiche premi **Chiedi di
  nuovo**. L'aiutante non propone da solo. «Ricomincia» svuota il paragrafo e
  aspetta: puoi sempre tornare indietro con **↶ Annulla**.
- **La prima versione deve essere italiana.** Se il modello ripete l'inglese,
  scrive meno della metà delle parole o risponde tutto in inglese, il server la
  scarta, fa riprovare l'aiutante una volta e, se sbaglia ancora, avvisa e
  lascia il paragrafo vuoto.
- Il clic su una parola sottolineata apre la proposta: accetti o rifiuti. Solo
  il clic del traduttore cambia il testo.
- Il testo si corregge anche a mano, dopo la consegna e dopo l'approvazione: si
  salva quando esci dalla casella.
- **↶ Annulla e ↷ Ripeti**, sotto il pannello destro. Vale per ogni azione:
  accettare o rifiutare una proposta, correggere a mano, consegnare, approvare,
  riaprire, ricominciare, una modifica della chat. Le ultime 20 azioni restano
  nel **Registro**, con chi l'ha fatta e a che ora: ogni riga ha il suo
  «↶» per tornare a prima di quell'azione.
- **Annulla la decisione.** Una proposta accettata o rifiutata torna «in
  attesa» con un clic: la decisione non è più definitiva.
- **Riapri il paragrafo.** Anche dopo l'approvazione. Il paragrafo torna al
  lavoro: poi si consegna e si approva di nuovo.
- Seleziona un pezzo di originale o di traduzione e chiedi: si apre la barra
  «Chiedi su questa parte». La risposta resta salvata. Se c'è una proposta,
  «Applica» la mette nel testo.
- **Un pannello solo**, a destra: **Il paragrafo**. Mostra lo stato, quante
  proposte sono aperte, i controlli che segnalano e non scrivono, le domande
  salvate, e la sequenza di uscita:
  1. **Passa all'editor** (spento se resta una proposta aperta),
  2. **Approva il paragrafo** (compare solo dopo la consegna),
  3. **Riapri il paragrafo** (anche dopo l'approvazione).
- **Chat con l'aiutante.** La chat è una colonna verticale a destra del
  pannello laterale, e parla del paragrafo aperto. La maniglia sul suo lato
  sinistro regola la larghezza: trascinala, oppure usa le frecce; un doppio clic
  chiude la chat e la lascia solo come striscia stretta, un clic sulla striscia
  o un altro doppio clic la riapre. Così il testo originale e la traduzione
  tengono tutta la larghezza che ti serve. Il pulsante **Chat** in testata porta
  il cursore nella casella della chat. Chiedi un suggerimento o una modifica:
  l'aiutante risponde e, se la richiesta è una modifica, cambia il testo. Su un
  paragrafo **approvato** non tocca il testo: le modifiche diventano proposte
  aperte e l'approvazione resta tua. Nel messaggio trovi «↺ Riapri e decidi»:
  riapre il paragrafo, poi accetti o rifiuti. Se accetti direttamente una
  proposta, il paragrafo si riapre da solo e «↶ Annulla» rimette anche
  l'approvazione. Ogni modifica resta scritta nella chat con il suo «Annulla»,
  che rimette il testo di prima.
- **Memoria del libro.** Il pannello destro ha due schede in alto:
  **Il paragrafo** e **Memoria**. Il pulsante **Memoria del libro** in testata
  apre la scheda **Memoria**. Mostra le regole del
  libro: «chiama il cappellaio solo «Cappellaio»», «il gatto è il Gatto del
  Cheshire», e così via. Le regole valgono per tutto il libro:
  vanno in ogni prompt dell'aiutante (prima versione, proposte, domande, chat).
  Si aggiungono, si modificano e si eliminano a mano. Una regola eliminata va
  in **Regole eliminate** e si può rimettere con «↶ Ripristina». Puoi anche
  dirle in chat: l'aiutante propone la regola e tu la salvi con un clic.
  Ogni regola può avere una parola vietata: il controllo **Memoria del libro**
  la cerca nel testo e segnala. Segnala soltanto: non blocca.
- Le proposte non sono in un elenco: stanno nel testo. Punta una parte colorata
  e la proposta compare in una finestra, con «Accetta» e «Rifiuta».
- Lo stato del paragrafo si vede in un punto solo, la testata Integrazione:
  `Vuoto`, `Bozza`, `Pronto`, `Consegnato`, `Approvato`.

## Avvio

Serve Node 20 o più nuovo. L'app non ha dipendenze; la prova end-to-end ne
ha una (vedi «Test»).

```bash
cp .env.example .env    # metti la chiave e il modello
npm start               # http://127.0.0.1:8787
```

Il provider è compatibile OpenAI: va bene OpenAI, LM Studio o Ollama con
endpoint `/v1`.

```env
OPENAI_API_KEY=sk-...
OPENAI_BASE_URL=https://api.openai.com/v1
OPENAI_MODEL=gpt-4o-mini
```

Con OpenRouter:

```env
OPENAI_API_KEY=sk-or-v1-...
OPENAI_BASE_URL=https://openrouter.ai/api/v1
OPENAI_MODEL=openai/gpt-4o-mini
```

### Demo senza chiave

```bash
AI_PROVIDER=stub npm start
```

I paragrafi 3, 4 e 5 hanno proposte demo pronte. Gli altri chiedono la chiave.

## Test

```bash
npm install       # una volta sola: serve solo alla prova end-to-end
npm test          # 40 controlli del server
npm run test:e2e  # 23 controlli sull'interfaccia vera, in Chrome
```

Le due prove copiano `server/`, `web/` e `data/` in una cartella temporanea e
usano il provider demo: il libro vero non viene toccato. La prova end-to-end
clicca come un traduttore e copre approva, annulla, ripeti, riapri dopo
l'approvazione e annulla la decisione. Usa il Chrome installato; per un altro
browser: `CHROME_PATH=/percorso/di/chrome npm run test:e2e`.

## Come si lavora

1. La colonna di sinistra mostra l'albero: capitoli, sottocapitoli, paragrafi,
   con i contatori `fatti/totali` su ogni ramo.
2. Scegli un paragrafo.
3. «Chiedi all'aiutante»: arriva la prima versione e arrivano le proposte.
4. Clic su una parola sottolineata: accetti o rifiuti ogni proposta.
5. Controlla l'anteprima e i controlli a destra.
6. «Passa all'editor», poi «Approva il paragrafo».
7. Puoi anche scrivere a mano nel testo: la modifica salva da sola e chiude le
   proposte aperte di quel paragrafo.

## Struttura del documento

Il pulsante **Struttura** apre il pannello per importare un testo nuovo.
Il codice spezza il testo in blocchi (una riga vuota separa un blocco dal
seguente) e segna i blocchi che possono essere un titolo. L'IA sceglie solo
quali sono titoli e di che livello: il testo non viene mai riscritto.
Poi correggi a mano: livello, blocco di testo, esclusione di indici e note.

Funziona con testo incollato, file `.txt` e `.md`, e file `.docx` caricato dal
pannello. Il `.docx` si legge senza dipendenze npm: uno zip aperto con
`node:zlib`. I titoli veri di Word valgono subito; quelli scritti senza stile
li trova l'analisi IA.

Prima di sostituire il documento il server salva una copia di documento e stato
in `data/backups/` (le ultime 15 copie). Se ci sono paragrafi approvati,
l'importazione si ferma con un avviso e chiede una conferma esplicita.

Un documento nuovo parte con la **memoria del libro vuota**: le regole del libro
precedente non valgono per un altro libro. Restano nella copia di sicurezza,
insieme al documento vecchio. Il glossario resta.

## Struttura

```
server/index.mjs    server HTTP e API
server/store.mjs    stato, testo, conflitti, consegna e approvazione
server/document.mjs blocchi, candidati titolo, albero dei capitoli
server/ai.mjs       prompt e chiamate al modello
server/checks.mjs   controlli di integrazione
web/                interfaccia a quattro colonne
web/app.js          albero, aiutante, pannello Struttura
data/project.json   testo di partenza, glossario, dati demo
data/document.json  documento importato e regole del libro (non versionato)
data/state.json     stato di lavoro (non versionato)
mockup/             mockup HTML della prima fase
docs/piano.md       piano tecnico e prossimi passi
```

## API

`GET /api/project`, `GET /api/paragraphs/:id`,
`POST /api/paragraphs/:id/suggest`, `POST /api/paragraphs/:id/edits/:editId`,
`POST /api/paragraphs/:id/text`, `POST /api/paragraphs/:id/handoff`,
`POST /api/paragraphs/:id/approve`, `POST /api/paragraphs/:id/reopen`,
`POST /api/paragraphs/:id/reset`.

Chat: `POST /api/paragraphs/:id/chat` con `{message}`,
`POST /api/paragraphs/:id/chat/:msgId/undo`.

Memoria del libro: `GET /api/memory`, `POST /api/memory/rules` con
`{text, avoid}`, `POST /api/memory/rules/:id` con `{text, avoid}` o
`{action:"delete"}`.

Documento e struttura: `GET /api/document`, `POST /api/document/import`,
`POST /api/document/analyze`, `POST /api/document/block`,
`POST /api/document/sample`.

## Stato del progetto

Prima versione funzionante: un progetto, un utente, stato su file. Nessun login
e nessun database. Il piano completo è in [docs/piano.md](docs/piano.md).
Lo stato del lavoro, i limiti e i prossimi passi sono in
[docs/handoff.md](docs/handoff.md).
