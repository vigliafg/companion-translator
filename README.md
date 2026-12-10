# companion-translator

Un compagno AI di supporto ai traduttori umani.

Gli aiutanti propongono. Il traduttore decide, corregge, consegna e approva.
Nessun modello scrive nel testo senza un clic del traduttore.

## Cosa c'è dentro

- Quattro aiutanti con colori diversi nel testo: **Voce dell'autore** (viola),
  **Terminologo** (verde), **Lettore** (blu), **Scrittore** (terracotta).
- Una parola con due aiutanti ha un badge con il numero. Il clic apre le icone:
  accetti o rifiuti ogni proposta. Accettarne una rende «superato» l'altra.
- Colonna **Integrazione**: anteprima del testo che arriva all'editor, controlli
  che segnalano e non scrivono, e la sequenza di uscita:
  1. **Passa all'editor** (spento se resta una proposta aperta),
  2. **Approva il paragrafo** (compare solo dopo la consegna).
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

1. Scegli un paragrafo a sinistra.
2. «Chiedi agli aiutanti»: la Voce scrive la prima stesura, poi Terminologo,
   Lettore e Scrittore propongono.
3. Clic su una parola colorata: accetti o rifiuti ogni proposta.
4. Controlla l'anteprima e i controlli a destra.
5. «Passa all'editor», poi «Approva il paragrafo».
6. Puoi anche scrivere a mano nel testo: la modifica salva da sola e chiude le
   proposte aperte di quel paragrafo.

## Struttura

```
server/index.mjs   server HTTP e API
server/store.mjs   stato, testo, conflitti, consegna e approvazione
server/ai.mjs      prompt e chiamate al modello
server/checks.mjs  controlli di integrazione
web/               interfaccia a quattro colonne
data/project.json  testo di partenza, glossario, dati demo
data/state.json    stato di lavoro (non versionato)
mockup/            mockup HTML della prima fase
docs/piano.md      piano tecnico e prossimi passi
```

## API

`GET /api/project`, `GET /api/paragraphs/:id`,
`POST /api/paragraphs/:id/suggest`, `POST /api/paragraphs/:id/edits/:editId`,
`POST /api/paragraphs/:id/writer`, `POST /api/paragraphs/:id/text`,
`POST /api/paragraphs/:id/handoff`, `POST /api/paragraphs/:id/approve`,
`POST /api/paragraphs/:id/reopen`, `POST /api/paragraphs/:id/reset`.

## Stato del progetto

Prima versione funzionante: un progetto, un utente, stato su file. Nessun login
e nessun database. Il piano completo è in [docs/piano.md](docs/piano.md).
Lo stato del lavoro, i limiti e i prossimi passi sono in
[docs/handoff.md](docs/handoff.md).
