# Handoff — Companion Translator

Data: 10 dicembre 2026. Versione: 0.1.0.
Ultimo commit: `bd6c765` su `main` di `vigliafg/companion-translator`.

## 0. Ultima modifica: un aiutante solo e la struttura

Data: 11 dicembre 2026. Commit di riferimento: quello di questa modifica.

- **Un aiutante solo.** Al posto di Voce, Terminologo, Lettore e Scrittore c'è
  l'**Aiutante**. Una chiamata: scrive la prima versione se il paragrafo è
  vuoto, poi propone fino a 4 modifiche etichettate `letterale`,
  `idiomatico` o `voce`. Un solo colore, un solo badge.
- **Il glossario non è più un aiutante.** Resta una regola nel prompt e un
  controllo che segnala.
- **La riscrittura del paragrafo intero non c'è più** (il vecchio Scrittore).
- **Nuova sezione Struttura.** La colonna di sinistra è un albero
  capitoli → sottocapitoli → paragrafi con i contatori per ramo. Il pulsante
  Struttura apre il pannello di importazione: incolli il testo, il codice lo
  spezza in blocchi e segna i candidati titolo, l'IA dice quali sono titoli e
  di che livello. Il testo non viene mai riscritto.
- **Lettera del `.docx`.** Il pannello Struttura accetta un file `.docx`.
  `server/docx.mjs` apre lo zip con `node:zlib` e legge `word/document.xml`.
  I titoli con stile Word diventano titoli; gli altri blocchi restano testo e
  l'analisi IA cerca i titoli non formattati. Limite 25 MB. Niente `.doc`
  vecchio, niente `.odt`.
- **Correzione a mano su tutto.** Puoi scrivere nel paragrafo anche dopo la
  consegna e l'approvazione: il testo si salva quando esci dalla casella e lo
  stato non cambia. Le parti già toccate restano colorate (`e.sig`) finché il
  testo c'è.
- **Domande su una parte.** Selezioni un pezzo di originale o di traduzione:
  si apre la barra «Chiedi su questa parte». La domanda è facoltativa. Il
  server chiama `askAbout` in `server/ai.mjs` (una chiamata, max 4 frasi) e
  salva la risposta in `e.notes`. Se c'è una proposta di sostituzione, la
  applichi con «Applica»: il testo cambia solo su quel clic. Storia delle
  domande: riga dell'aiutante, ultime 6.
- **Un pannello solo.** «Chi aiuta» e «Integrazione» non ci sono più. A
  destra c'è **Il paragrafo**: stato, proposte aperte, controlli che segnalano,
  domande salvate, e i due pulsanti della sequenza. Le proposte non sono più
  elencate in colonna: stanno nel testo.
- **La proposta arriva dal testo.** Le parti colorate portano il puntatore:
  passi il mouse su una parte e la proposta compare in una finestra, con
  «Accetta» e «Rifiuta». Sulle parti già accettate la finestra dice
  «accettata» e non ha pulsanti. Il clic funziona ancora.
- **Il flusso, adesso.** Scegli il paragrafo → l'aiutante parte da solo
  (prima versione se è vuoto, altrimenti modifiche) → clicchi le proposte e
  decidi → «Passa all'editor» → «Approva il paragrafo».
  L'aiutante non riparte se c'è una proposta aperta o se ha già lavorato su
  quel testo: il server risponde `skipped: true` in pochi millisecondi e non
  chiama il modello. «Chiedi di nuovo» manda `force: true`.
- **Guardia sulla prima versione.** Prima di salvare la prima versione il
  server controlla che sia davvero una traduzione: se ripete una parte
  dell'inglese, se è troppo corta (meno della metà delle parole
  dell'originale) o se è tutta in inglese, la scarta. L'aiutante riprova una
  volta con un avviso; se sbaglia di nuovo la risposta è 502 con il motivo e il
  paragrafo resta vuoto. «Chiedi di nuovo» fa un altro tentativo.
- **Guardia grammaticale.** Il server rifiuta le modifiche che rompono la
  frase: se la stringa sostituita comincia con un infinito e la proposta lo
  toglie dopo una preposizione, l'edit prende un avviso e il clic su Accetta
  risponde 409. Il testo non cambia. È una rete limitata: non è un correttore
  grammaticale completo, la frase va sempre riletta.
- **Copie di sicurezza.** Prima di sostituire il documento (import o
  «Apri Alice») il server salva documento e stato in `data/backups/`, ultime 15
  copie. La cartella non è versionata. Se ci sono paragrafi approvati, la
  sostituzione si ferma con un avviso e serve una conferma esplicita.
  Il ripristino non è automatico: la copia è un file JSON da leggere a mano.
- **Id stabili.** L'id di un paragrafo è l'id del suo blocco. Se più avanti
  aggiungi un titolo, il lavoro già fatto resta attaccato al suo paragrafo.
- Testo di esempio: Alice divisa in 4 capitoli e 6 sottocapitoli, 8 paragrafi.
  I paragrafi 3, 4 e 5 hanno dati demo per `AI_PROVIDER=stub`.

Prova fatta: analisi di un testo di 6 blocchi con 3 titoli veri. L'IA ha
riconosciuto tutti e tre in 1,6 secondi. Generazione dell'aiutante su due
paragrafi: 1,8 e 2,7 secondi, 2 proposte ciascuno.

## 1. Dove siamo

L'app funziona con un modello vero (OpenRouter, `openai/gpt-4o-mini`). Il
traduttore sceglie un paragrafo, chiede le proposte, decide parola per parola,
controlla l'anteprima, consegna e approva.

Provati end-to-end i paragrafi 4, 7 e 8 di Alice. Il paragrafo 6 è in bozza.
Lo stato di lavoro sta in `data/state.json`: è su questa macchina e non è
versionato.

## 2. Avvio in cinque minuti

```bash
cd companion-translator
cp .env.example .env      # se non c'è già
npm start                 # http://127.0.0.1:8787
```

`.env` deve contenere la chiave:

```env
OPENAI_API_KEY=sk-or-v1-...
OPENAI_BASE_URL=https://openrouter.ai/api/v1
OPENAI_MODEL=openai/gpt-4o-mini
PORT=8787
```

La chiave è anche in `~/openr.txt` (fuori dal repository). Non mettere mai la
chiave nel codice, nei commit o nel browser.

Demo senza rete e senza chiave: `AI_PROVIDER=stub npm start`. I paragrafi 3, 4
e 5 hanno proposte demo.

## 3. Come è fatto

```
server/index.mjs   server HTTP, API, file statici, lettura del .env
server/store.mjs   stato, testo, conflitti, consegna, approvazione
server/ai.mjs      quattro prompt e chiamata al provider
server/checks.mjs  controlli: decisioni, glossario, ripetizioni, lunghezza
web/               interfaccia a quattro colonne (index.html, app.js, style.css)
data/project.json  8 paragrafi di Alice, glossario, dati demo
data/state.json    stato di lavoro, non versionato
mockup/            mockup HTML della prima fase, solo riferimento
docs/piano.md      piano tecnico
```

Nessuna dipendenza npm. Node 20 o più nuovo.

## 4. Regole di prodotto, da non rompere

- Il centro sono l'originale e il testo approvato.
- Solo il clic del traduttore cambia il testo.
- La Voce dell'autore scrive per prima. Poi Terminologo, Lettore e Scrittore
  ricevono il suo testo e propongono.
- Ogni aiutante lascia un colore: Voce viola, Terminologo verde, Lettore blu,
  Scrittore terracotta.
- Una parola con due aiutanti ha un badge con il numero. Il clic apre le icone.
  Accettarne una rende «superata» l'altra.
- Una sequenza sola: prima **Passa all'editor**, poi **Approva il paragrafo**.
  Un pulsante per volta.
- Lo stato sta in un punto solo: la pillola della testata Integrazione
  (`Vuoto`, `Bozza`, `Pronto`, `Consegnato`, `Approvato`).
- L'anteprima di integrazione è testo pulito, senza pallini. I numeri restano
  nel testo di lavoro.
- I controlli segnalano e non scrivono.
- La modifica a mano chiude le proposte aperte del paragrafo.

## 5. Cosa è stato verificato

Con il modello vero:
- 4 proposte su 3 paragrafi, in 3–5 secondi, tutte con Voce, Terminologo,
  Lettore e Scrittore.
- Cancelli: «Approva» prima della consegna dà errore. La consegna con proposte
  aperte dà errore. Dopo l'approvazione il testo non si tocca più.
- Accettazione e rifiuto delle modifiche, colore che resta dopo l'accettazione.
- Scrittore accettato sul paragrafo 4, rifiutato su 7 e 8.

Nell'interfaccia: clic sulla parola condivisa, scheda con le due icone,
accettazione, anteprima pulita, consegna e approvazione, 4/8 approvati.
Schermo largo 1440 px e stretto 430 px, senza scorrimento orizzontale.
Console vuota.

## 6. Difetti trovati e corretti

- Il modello metteva puntini e virgolette attorno alle stringhe delle modifiche.
  Ora le stringhe si ripuliscono e la modifica vale solo se il testo la contiene.
- `PORT=0` dell'ambiente vinceva sul `.env`. Ora il `.env` ha la precedenza.
- Il Terminologo scriveva «il Lepre Marzolina». Ora include l'articolo.
- Il Terminologo proponeva termini inglesi nel testo italiano. Ora il prompt lo
  vieta e il server scarta quelle modifiche.

## 7. Limiti noti

- **Il glossario non blocca.** Segnala soltanto: un paragrafo può essere
  approvato con un termine mancante (è successo sul 7).
- Lo Scrittore sostituisce la base, ma le modifiche già accettate restano se il
  loro testo esiste ancora. Il risultato può mescolare due aiutanti.
- Non si può annullare un'approvazione. «Riapri le decisioni» vale solo prima.
- Un progetto, un utente, stato su file. Niente login, niente database.
- Nessun test automatico nel repository. Le prove sono state fatte a mano, via
  API e interfaccia.
- La qualità italiana dipende dal modello. Le proposte vanno sempre lette.

## 8. Prossimi passi suggeriti

1. Test automatici su conflitti, cancello di consegna e calcolo del testo.
2. Decidere se il glossario debba bloccare la consegna.
3. Esportare il paragrafo approvato verso l'editor esterno.
4. Più progetti e glossario modificabile dall'interfaccia.
5. Confronto parola per parola tra proposta e testo accettato.
6. Riportare il paragrafo 6 a uno stato pulito e rifare la prova.

## 9. Comandi utili

```bash
npm start                                        # server
AI_PROVIDER=stub npm start                       # demo senza chiave
curl -s http://127.0.0.1:8787/api/project        # stato del progetto
curl -s -X POST http://127.0.0.1:8787/api/paragraphs/4/suggest \
  -H 'content-type: application/json' -d '{}'    # proposte
```

L'elenco completo delle API è in [piano.md](piano.md).
