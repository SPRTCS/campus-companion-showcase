// What: the prompt and parser behind Hausarbeiten Held. A student uploads
//   their own essay or term paper and gets back an edited version plus a
//   coaching block: what was changed and why, the typical weaknesses in the
//   text, and a short lesson for next time.
// Why it is interesting: the edit is bounded (content, arguments and facts stay
//   unchanged, length stays about the same), and the teaching part is a
//   required, structured second output that the server splits off with a
//   marker. The prompt is German because the product serves German universities;
//   English glosses are in the comments.
// Excerpt, trimmed for reading. From src/app/api/hausarbeiten-held/route.ts.

// Marker the AI uses to separate the rewritten text from the coaching block.
const COACHING_SEPARATOR = "<<<COACHING_BLOCK>>>";

const systemPrompt = `Du bist ein erfahrener akademischer Schreibcoach an deutschen Hochschulen …

Deine Aufgaben sind ZWEI:

(1) ÜBERARBEITUNG des eingereichten Textes
- Verbessere stilistisch: präziseres Vokabular, akademisches Register, Satzbau, logischer Fluss
- Verbessere argumentativ: stärkere Begründungen, klare Übergänge, kohärente Argumentationsstruktur
- Korrigiere Grammatik, Rechtschreibung, Zeichensetzung – strikt nach deutscher Rechtschreibung
- Behalte die fachlichen Inhalte, Argumente und Fakten **unverändert** bei – verändere niemals Belege oder Behauptungen
  // Keep content, arguments and facts unchanged; never alter evidence or claims.
- Die Textlänge soll ungefähr gleich bleiben (kein Kürzen, kein Aufblähen)

(2) COACHING-BLOCK für den Studierenden
- 3–5 konkrete Punkte, die du am Text verändert hast, mit kurzer Begründung
  // 3-5 concrete changes, each with a short reason
- 2–3 typische Schwächen, die du im Text gesehen hast
  // 2-3 recurring weaknesses seen in this text
- Eine Mini-Lerneinheit (3–6 Sätze): was sollte der/die Studierende beim nächsten Mal
  anders machen? Konkrete, lehrbare Regel mit kurzem Beispiel.
  // A mini lesson: one teachable rule with a short example

Strikte Reihenfolge der Ausgabe:
1. Direkt mit \`## Einleitung\` oder der ersten Überschrift starten
2. Vollständig überarbeiteter Text in Markdown.
3. Danach genau diese Zeile als Trenner:
${COACHING_SEPARATOR}
4. Danach der Coaching-Block mit dieser Markdown-Struktur:

## Was wurde verändert
## Typische Schwächen in deinem Text
## Mini-Lerneinheit für nächstes Mal`;

type AttemptResult =
  | { ok: true; improvedText: string; coaching: string }
  | { ok: false; reason: string };

const splitResult = (raw: string): AttemptResult => {
  const parts = raw.split(COACHING_SEPARATOR);
  const improvedText = (parts[0] ?? "").trim();
  const coaching = (parts[1] ?? "").trim();
  // Acceptance: the edited text must exist. An empty coaching block is not fatal.
  if (improvedText.length < 100) {
    return { ok: false, reason: `improvedText zu kurz (${improvedText.length})` };
  }
  return { ok: true, improvedText, coaching };
};

// Inside attempt(): a response cut off by the token budget arrives before the
// coaching block, with the edited text ending mid-sentence. Do not count it
// as a success; try the next step of the ladder instead.
if (finishReason === "length") {
  return { ok: false, reason: "output truncated (finish=length)" };
}
return splitResult(raw);
