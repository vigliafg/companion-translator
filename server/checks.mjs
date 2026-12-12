const words = t => (t || "").toLowerCase().match(/[\p{L}\p{N}’']+/gu) || [];

/** Controlli di integrazione: segnalano e non scrivono. */
export function checksFor(entry, p, text, open, glossaryAll = [], rulesAll = []) {
  const list = [];
  const w = words(text);

  list.push(open
    ? { ok: false, label: "Decisioni chiuse", detail: `${open} ${open === 1 ? "proposta aperta" : "proposte aperte"}: la consegna resta spenta.` }
    : { ok: true, label: "Decisioni chiuse", detail: "Nessuna proposta aperta." });

  const glossary = glossaryAll.filter(g => p && p.source.toLowerCase().includes(g.src.toLowerCase()));
  const missing = glossary.filter(g => !text.includes(g.tgt));
  list.push(missing.length
    ? { ok: false, label: "Glossario", detail: `Manca: ${missing.map(g => g.tgt).join(", ")}.` }
    : { ok: true, label: "Glossario", detail: glossary.length ? "Tutti i termini del paragrafo sono nel testo." : "Nessun termine del glossario in questo paragrafo." });

  const guarded = rulesAll.filter(r => r.avoid && r.avoid.length >= 3);
  // Una parola vietata che fa parte di un nome del glossario non è un errore.
  const broken = guarded.filter(r => {
    const a = r.avoid.toLowerCase();
    if (glossaryAll.some(g => g.tgt && g.tgt.toLowerCase().startsWith(a))) return false;
    return text.toLowerCase().includes(a);
  });
  list.push(broken.length
    ? { ok: false, label: "Memoria del libro", detail: broken.map(r => `Non usare «${r.avoid}»: ${r.text}`).join(" · ") }
    : { ok: true, label: "Memoria del libro", detail: rulesAll.length ? `${rulesAll.length} ${rulesAll.length === 1 ? "regola del libro rispettata" : "regole del libro rispettate"}.` : "Nessuna regola del libro." });

  const count = new Map();
  w.filter(x => x.length > 3).forEach(x => count.set(x, (count.get(x) || 0) + 1));
  const rep = [...count.entries()].filter(([, n]) => n >= 3).sort((a, b) => b[1] - a[1]);
  list.push(rep.length
    ? { ok: false, label: "Ripetizioni", detail: rep.slice(0, 3).map(([x, n]) => `«${x}» ${n} volte`).join(" · ") }
    : { ok: true, label: "Ripetizioni", detail: "Nessuna parola ripetuta tre volte." });

  const srcW = words(p && p.source).length;
  const ratio = srcW ? w.length / srcW : 0;
  const fine = !text || (ratio >= 0.75 && ratio <= 1.7);
  list.push(fine
    ? { ok: true, label: "Lunghezza", detail: text ? `${w.length} parole su ${srcW} inglesi.` : "Nessun testo." }
    : { ok: false, label: "Lunghezza", detail: `${w.length} parole su ${srcW} inglesi: controllo a mano.` });

  return list;
}
