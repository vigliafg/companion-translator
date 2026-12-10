# Companion Translator — piano tecnico

Un compagno per il traduttore umano. Gli aiutanti propongono. Il traduttore
decide, corregge, consegna e approva. Nessun modello scrive nel testo senza un
clic del traduttore.

## 1. Regole fisse

- Il centro resta l'originale e il testo approvato.
- Solo il clic del traduttore cambia il testo.
- La Voce dell'autore lavora per prima: produce la prima stesura.
- Ogni aiutante che scrive lascia un colore nel testo: Voce viola, Terminologo
  verde, Lettore blu, Scrittore terracotta.
- Una parola con più aiutanti ha un badge con il numero. Il clic apre le icone:
  accettare un aiutante rende «superato» l'altro.
- I controlli segnalano e non scrivono.
- Una sequenza sola: prima la consegna all'editor, poi l'approvazione. Un
  pulsante per volta. Lo stato si vede in un punto solo, la testata
  «Integrazione».

## 2. Aiutanti e compiti

| Aiutante | Compito | Unità | Forma della proposta |
| --- | --- | --- | --- |
| Voce dell'autore | Prima traduzione, tono e ritmo | paragrafo | testo intero |
| Terminologo | Allinea i termini del glossario | parola o frase | modifiche puntuali |
| Lettore | Semplifica le frasi difficili | frase | modifiche puntuali |
| Scrittore | Riscrive il paragrafo con un metodo | paragrafo | testo intero |

Le modifiche puntuali hanno la forma `{from, to, why}`. `from` è una stringa
esatta del testo italiano. Questo evita diff fragili e rende il conflitto
esplicito: due aiutanti sullo stesso `from` sono un conflitto.

## 3. Stato del paragrafo

```json
{
  "id": 3,
  "base": "testo della Voce",
  "edits": [
    { "id": "e1", "h": "term", "from": "rispose il Gatto",
      "to": "rispose il Gatto del Cheshire", "why": "...", "st": "pend" }
  ],
  "writer": { "text": "...", "why": "...", "st": "pend" },
  "handed": false,
  "approved": false
}
```

- `st` = `pend` (aperta), `acc` (accettata), `rej` (rifiutata), `sup`
  (superata da un altro aiutante).
- Il testo si ricalcola sempre come `base` più le modifiche accettate. Nessun
  testo scritto a mano viene perso: la modifica manuale diventa la nuova base e
  chiude le proposte aperte.
- Stato visibile: `Vuoto`, `Bozza` (testo con decisioni aperte), `Pronto`
  (nessuna decisione aperta), `Consegnato`, `Approvato`.

## 4. Sequenza di uscita

1. **Consegna** — «Passa all'editor». Spento se resta una proposta aperta o un
   conflitto.
2. **Approvazione** — «Approva il paragrafo». Compare solo dopo la consegna.
3. **Fine** — nessun pulsante. «Riapri le decisioni» annulla la consegna, non
   l'approvazione.

## 5. Architettura

- `server/index.mjs` — server HTTP, nessuna dipendenza esterna. Serve `web/` e
  l'API JSON.
- `server/ai.mjs` — chiamata al provider compatibile OpenAI. Un prompt per
  aiutante, risposta JSON.
- `server/store.mjs` — stato, calcolo del testo, conflitti, consegna.
- `server/checks.mjs` — controlli di integrazione (glossario, ripetizioni,
  copertura).
- `web/` — interfaccia a quattro colonne: paragrafi, originale e testo, chi
  aiuta, integrazione.
- `data/project.json` — testo di partenza, glossario, dati demo.
- `data/state.json` — stato di lavoro, non versionato.

## 6. API

| Metodo e percorso | Cosa fa |
| --- | --- |
| `GET /api/project` | Progetto, paragrafi, stato |
| `GET /api/paragraphs/:id` | Un paragrafo |
| `POST /api/paragraphs/:id/suggest` | Chiede le proposte ai quattro aiutanti |
| `POST /api/paragraphs/:id/edits/:editId` | `{action: accept\|reject}` |
| `POST /api/paragraphs/:id/writer` | `{action: accept\|reject}` |
| `POST /api/paragraphs/:id/text` | `{text}` modifica a mano |
| `POST /api/paragraphs/:id/handoff` | Consegna all'editor |
| `POST /api/paragraphs/:id/approve` | Approvazione |
| `POST /api/paragraphs/:id/reopen` | Annulla la consegna |
| `POST /api/paragraphs/:id/reset` | Riporta il paragrafo all'inizio |

## 7. Simplificazioni di questa fase

- Un progetto solo, un utente, file su disco. Niente login, niente database.
- Modifiche puntuali come stringhe, non diff a livello di caratteri.
- La modifica a mano chiude le proposte aperte del paragrafo.
- Lo Scrittore propone un paragrafo intero; accettarlo sostituisce la base.
- Demo senza chiave: `AI_PROVIDER=stub` usa i dati demo dei paragrafi 3, 4, 5.

## 8. Prossimi passi

- Revisione delle proposte a mano prima della consegna, con confronto parola
  per parola.
- Test automatici sul calcolo dei conflitti e sul cancello di consegna.
- Più progetti e glossario modificabile dall'interfaccia.
- Esportazione del paragrafo approvato verso l'editor esterno.
