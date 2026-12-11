# companion-translator

Un compagno AI di supporto ai traduttori umani.

Gli aiutanti propongono. Il traduttore decide, corregge, consegna e approva.
Nessun modello scrive nel testo senza un clic del traduttore.

## Cosa c'è dentro

- **Un aiutante solo**, colore viola. Scrive la prima versione italiana e
  propone fino a 4 modifiche, ognuna con il suo angolo: `letterale`,
  `idiomatico`, `voce` dell'autore.
- **Parte da solo.** Scegli un paragrafo e l'aiutante lavora subito: se il
  paragrafo è vuoto scrive la prima versione, altrimenti propone le modifiche.
  Non riparte se c'è già una proposta aperta o se ha già lavorato su quel
  testo. «Chiedi di nuovo» forza una nuova chiamata.
- **La prima versione deve essere italiana.** Se il modello ripete l'inglese,
  scrive meno della metà delle parole o risponde tutto in inglese, il server la
  scarta, fa riprovare l'aiutante una volta e, se sbaglia ancora, avvisa e
  lascia il paragrafo vuoto.
- Il clic su una parola sottolineata apre la proposta: accetti o rifiuti. Solo
  il clic del traduttore cambia il testo.
- Il testo si corregge anche a mano, dopo la consegna e dopo l'approvazione: si
  salva quando esci dalla casella.
- Seleziona un pezzo di originale o di traduzione e chiedi: si apre la barra
  «Chiedi su questa parte». La risposta resta salvata. Se c'è una proposta,
  «Applica» la mette nel testo.
- **Un pannello solo**, a destra: **Il paragrafo**. Mostra lo stato, quante
  proposte sono aperte, i controlli che segnalano e non scrivono, le domande
  salvate, e la sequenza di uscita:
  1. **Passa all'editor** (spento se resta una proposta aperta),
  2. **Approva il paragrafo** (compare solo dopo la consegna).
- Le proposte non sono in un elenco: stanno nel testo. Punta una parte colorata
  e la proposta compare in una finestra, con «Accetta» e «Rifiuta».
- Lo stato del paragrafo si vede in un punto solo, la testata Integrazione:
  `Vuoto`, `Bozza`, `Pronto`, `Consegnato`, `Approvato`.

## Avvio

Serve Node 20 o più nuovo. Nessuna dipendenza da installare.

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
data/document.json  documento importato (non versionato)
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

Documento e struttura: `GET /api/document`, `POST /api/document/import`,
`POST /api/document/analyze`, `POST /api/document/block`,
`POST /api/document/sample`.

## Stato del progetto

Prima versione funzionante: un progetto, un utente, stato su file. Nessun login
e nessun database. Il piano completo è in [docs/piano.md](docs/piano.md).
Lo stato del lavoro, i limiti e i prossimi passi sono in
[docs/handoff.md](docs/handoff.md).
