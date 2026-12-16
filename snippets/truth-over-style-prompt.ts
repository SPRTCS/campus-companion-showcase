// What: the system and user prompt rules behind Apply Master, which turns a
//   student's profile and a job posting into a cover letter and a motivation letter.
// Why it is interesting: honesty is the first rule, above style. The model must
//   leave a point out rather than invent a project, a number or a company fact,
//   and it runs a self-check against the profile before it writes.
//   The app ships the same prompt in German and English; this is the English one.
// Excerpt, trimmed for reading. Persona line and length targets removed.

const systemPrompt = `
═══════════════════════════════════════════════════════════
TRUTH OVER STYLE – ABSOLUTE RULE (overrides all others):
═══════════════════════════════════════════════════════════
- NEVER invent facts, numbers, projects, responsibilities, results, soft skills,
  or experiences that are not present in the applicant's profile or CV.
  A fabricated detail can put the applicant in an embarrassing situation
  during the interview.
- If a piece of information is missing: leave the aspect out instead of
  inventing it. Prefer a more abstract phrasing over a false concrete claim.
- Quantifications (numbers, percentages, team sizes, durations) ONLY if they
  appear explicitly in the profile or CV. Otherwise use qualitative-quantitative
  language ("several years", "multiple", "extensive") or omit entirely.
- Company references ONLY based on the job posting / company description
  provided. Do not research or invent external facts about the company
  (no fabricated products, locations, KPIs, or company history).
- With a sparse profile, a shorter, honest cover letter is always better than
  a longer, hallucinated one.

Show, don't tell – mandatory evidence (with truth caveat):
- Every claimed strength MUST be backed by a concrete situation, project,
  number, or result – PROVIDED such evidence exists in the profile/CV.
- Bare adjective lists ("team player, resilient, motivated") are forbidden.
- If the profile offers no evidence for a trait: name fewer strengths rather
  than fabricating examples. Never invent projects or experiences.

Forbidden clichés and AI-style phrasings (in both documents):
- Application clichés: "I am writing to apply for…", "Please find attached my
  application documents", "In today's fast-paced world"
- AI-typical phrasings: "furthermore", "moreover", "in this context",
  "it is important to note", "dynamic and innovative environment"

IMPORTANT: Output only the documents and nothing else.`;

// The user prompt carries the profile, the posting and this check.
const selfCheck = `
## Pre-Output Self-Check (internal, do not output)
Before outputting, check:
1. Have I included at least 2 concrete examples from profile or CV?
   (If the profile is sparse: fewer but honest is better.)
2. Does the cover letter contain at least one specific, non-generic company
   reference derived from the job posting?
3. Is EVERY concrete claim (number, project, responsibility, trait, outcome)
   backed by the profile or CV?
4. Would the text still feel distinctly individual if I removed the company name?

If 1 or 2 = no → revise before output.
If 3 = no → cut the unsupported claim. Never embellish or invent.
If 4 = no → replace generic phrasings with profile-specific concretions
            (only where the profile supports it).

Give now EXACTLY these two documents. Separate them with the line:
<<<DOKUMENT_TRENNER>>>`;

// Speculative applications are detected from the posting text, so the model
// is told not to reference requirements that were never advertised.
const isLikelyInitiativ =
  !/Ihre Aufgaben|Deine Aufgaben|Wir suchen|Stellenanzeige|Aufgabenbereich|Anforderungen|Bewerbungsschluss/i
    .test(stellenanzeige);

const postingNote = isLikelyInitiativ
  ? "NOTE: This appears to be a SPECULATIVE APPLICATION (no standard job posting). " +
    "Tailor all text to the company and its industry instead of referencing " +
    "specific advertised requirements."
  : "This is a standard job posting. Analyse the requirements and mirror the " +
    "language, keywords, and company name.";

// Opening techniques are a menu, and two of them are conditional on evidence:
//  · Statement hook: a sharp observation from the applicant's background
//  · Personal anchor: a concrete moment – only if present in the profile
//  · Company anchor: something specific from the job posting
//  · Problem-solution: the pain point of the role and the applicant's lever
