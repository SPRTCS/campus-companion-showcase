# Campus Companion

![Campus Companion: the "About" page of the live site with its mission line, and a phone showing the Apply Master section](assets/hero.png)

Campus Companion is a live web app that coaches students through academic writing and career documents, built so that it leaves gaps open rather than inventing facts.

[![Live](https://img.shields.io/badge/live-campus--companion.de-1d2f6b?style=flat-square)](https://campus-companion.de)
![Next.js](https://img.shields.io/badge/Next.js_16-React_19-000?style=flat-square&logo=nextdotjs&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178C6?style=flat-square&logo=typescript&logoColor=white)
![Stripe](https://img.shields.io/badge/payments-Stripe-635BFF?style=flat-square&logo=stripe&logoColor=white)

## At a glance

<table>
<tr><td width="150"><strong>Status</strong></td><td>Live at <a href="https://campus-companion.de">campus-companion.de</a>. Repository started February 2026, latest commit November 2026. Free Basis tier plus Stripe subscriptions per product. Thesis Companion is marked beta.</td></tr>
<tr><td width="150"><strong>Role</strong></td><td>Designed and built by Arman Samary: product, prompts, web app, payments, operations.</td></tr>
<tr><td width="150"><strong>Stack</strong></td><td>Next.js 16 (App Router), React 19, TypeScript, Prisma, PostgreSQL, Auth.js v5 (beta), OpenAI API, Stripe, Resend, docx, pptxgenjs, React PDF</td></tr>
<tr><td width="150"><strong>Size</strong></td><td>About 30k lines of TypeScript, 77 commits (December 2026). No automated test suite yet.</td></tr>
<tr><td width="150"><strong>Interesting for</strong></td><td>Prompt design against fabrication, reliable output from reasoning models, usage quotas, subscription billing.</td></tr>
</table>

## What it does

- **Apply Master** turns a profile and a job posting into a cover letter, a motivation letter and a CV, exported as PDF. Details that are missing from the profile stay out of the letters.
- **Hausarbeiten Held** edits an essay or term paper the student wrote and adds a coaching block: what changed and why, recurring weaknesses, and a short lesson for next time.
- **Thesis Companion** (beta) offers 22 tools for a thesis: finding a topic, outline, research questions, literature search, feedback on a draft, citations, flashcards, quizzes and a PowerPoint draft.
- **Thesis Master** revises the style of a chapter the student wrote toward the academic register they aim for. The prompt forbids changes to content, arguments or facts.
- Uploads accept PDF and DOCX. Results export to DOCX, PDF or PPTX.
- Each product has its own plan: a free Basis tier with a monthly quota, and paid Plus and Pro plans through Stripe. Six-month access codes can extend a plan.

![Apply Master and "Why us" sections on desktop, Hausarbeiten Held and Thesis Companion on a phone](assets/gallery.png)

<sub>UI shown in German. Captured from the public pages of the live site, December 2026, without signing in.</sub>

## The hard parts

### 1. Honesty is the first rule of the prompt

A cover letter generator fails in the worst way when it invents a project or a number the applicant cannot defend in an interview. The Apply Master prompt opens with a "truth over style" block that ranks above every style rule. No facts, numbers or company details may appear unless they are in the profile, the CV or the posting. If evidence is missing, the point is dropped. "Show, don't tell" applies only where the profile supports it. Before writing, the model runs a four-question self-check and must cut any claim it cannot trace back to the input. The app also detects speculative applications, so the letter does not answer requirements that were never advertised.

```text
- NEVER invent facts, numbers, projects, responsibilities, results, soft skills,
  or experiences that are not present in the applicant's profile or CV.
- If a piece of information is missing: leave the aspect out instead of inventing it.
- With a sparse profile, a shorter, honest cover letter is always better than
  a longer, hallucinated one.
```

See [`snippets/truth-over-style-prompt.ts`](snippets/truth-over-style-prompt.ts).

### 2. Coaching is a required output, not an extra

Hausarbeiten Held returns two parts, split by a marker: the edited text and a coaching block with fixed sections. The edit is bounded: content, arguments and evidence stay unchanged, and the length stays about the same. The parser accepts an empty coaching block but rejects a missing or short text. A response cut off by the token limit fails, because the coaching block would be missing and the text would end mid-sentence. See [`snippets/coaching-block.ts`](snippets/coaching-block.ts).

### 3. A complete answer or a clean failure

Reasoning models count hidden reasoning against the completion budget, so a long document can stop mid-sentence and still return HTTP 200. Five AI routes and the CV extractor share one attempt ladder. Each task has a budget ceiling. A result with `finish_reason: "length"`, an empty body or a missing second document counts as a failure, and the next attempt gets twice the headroom. Each call times out at 85 seconds with SDK retries off, so three attempts fit in the route's 300-second limit. The document routes write a usage row only after a complete result exists, and streamed tools only after the stream has started, so a failed request does not cost the student a quota slot.

```ts
export function getAIAttempts(task: string): AIConfig[] {
  const primary = getAIConfig(task);
  const retryBudget = Math.min(98_304, primary.max_completion_tokens * 2);
  return [
    primary,
    { ...primary,
      reasoning_effort: primary.reasoning_effort === "high" ? "medium" : primary.reasoning_effort,
      max_completion_tokens: retryBudget },
    { ...primary, reasoning_effort: "low", max_completion_tokens: retryBudget },
  ];
}
```

See [`snippets/attempt-ladder.ts`](snippets/attempt-ladder.ts).

### 4. Model upgrades without silent downgrades

The text model is a single constant. A wrapper around the OpenAI client retries once with the previous model, but only when the API rejects the model or a parameter (404, or 400/403 naming the model or parameter). Timeouts, rate limits and server errors are not caught there, so a weaker model never quietly replaces the configured one for quality reasons. The same rule covers image generation for slide drafts.

### 5. Quotas per product, and a one-character bug

Every product stores its own plan and expiry date on the user, so a student can be on Pro for Apply Master and on Basis for Thesis Companion. Limit maps use `null` for "unlimited". A direct lookup like `limits[plan] ?? 3` would turn Pro's `null` into 3 and quietly give Pro subscribers the free limit. The shared helper uses `plan in limits` instead, and an expired plan falls back to Basis. Monthly usage is counted from the usage log, not from a cached counter. See [`snippets/plan-limits.ts`](snippets/plan-limits.ts).

### 6. Webhooks that arrive late or twice

Subscriptions and access code orders both run through Stripe Checkout, with signed webhooks. A renewal re-reads the subscription from Stripe and applies only if it is still active and the invoice is its latest one. The update never shortens a longer access period that a redeemed code already granted. Access codes are 12 characters from `crypto.randomBytes` over a 32-character alphabet without look-alike characters, so there is no modulo bias. See [`snippets/subscription-webhook.ts`](snippets/subscription-webhook.ts).

## Architecture

```mermaid
flowchart LR
  B["Browser"] --> P["Next.js pages"]
  B --> R["API route handlers"]
  P --> AU["Auth.js (credentials, Google)"]
  R --> AU
  R --> Q["Plan and quota check"]
  Q --> DB[("PostgreSQL via Prisma")]
  R --> L["Attempt ladder"]
  L --> OA["OpenAI API"]
  R --> EX["DOCX, PDF, PPTX export"]
  R --> UL["Usage log"]
  UL --> DB
  R --> SC["Stripe Checkout"]
  ST["Stripe webhooks"] --> W["Webhook handlers"]
  W --> DB
  W --> RS["Resend email"]
```

Boundaries, data flow, failure modes and the security model are in [ARCHITECTURE.md](ARCHITECTURE.md).

## Quality

- TypeScript in strict mode. Account, project, checkout and code redemption requests are validated with zod schemas.
- Every AI attempt logs its model, output length and finish reason, so truncation shows up in the logs.
- A pricing test runs the real access code checkout handler against a mocked Stripe API. It checks unit prices, quantity bounds, that the client cannot set the price, and that historical and discounted orders keep their original amount.
- Model choice and budgets live in one file. Upgrading the model is a one-line change with a documented fallback.
- The code-path comments explain past bugs where they matter, such as the `null ?? 3` quota bug.

## Limits and next steps

- There is no automated test suite beyond the pricing check. Route tests for quotas, the attempt ladder and the webhooks come next.
- Prompt quality is checked by hand. An evaluation set with sparse and rich profiles, scored against the four self-check questions, would make prompt changes measurable.
- Most of the interface and all prompts are German. Apply Master can also write in English.
- Thesis Companion is still in beta.

## In this repo

| Path | What it is |
|---|---|
| [`ARCHITECTURE.md`](ARCHITECTURE.md) | Boundaries, data flow, failure modes, security model |
| [`snippets/truth-over-style-prompt.ts`](snippets/truth-over-style-prompt.ts) | Apply Master's honesty rules and pre-output self-check |
| [`snippets/coaching-block.ts`](snippets/coaching-block.ts) | Hausarbeiten Held's bounded edit plus coaching output |
| [`snippets/attempt-ladder.ts`](snippets/attempt-ladder.ts) | Budgets, the three-step attempt ladder, the narrow model fallback |
| [`snippets/plan-limits.ts`](snippets/plan-limits.ts) | Per-product plans and the quota check |
| [`snippets/subscription-webhook.ts`](snippets/subscription-webhook.ts) | Renewal handling and access code generation |
| [`assets/`](assets/) | Hero, gallery and social preview images |

Libraries that matter: [Next.js](https://github.com/vercel/next.js) (MIT), [Prisma](https://github.com/prisma/prisma) (Apache-2.0), [Auth.js](https://github.com/nextauthjs/next-auth) (ISC), [openai-node](https://github.com/openai/openai-node) (Apache-2.0), [stripe-node](https://github.com/stripe/stripe-node) (MIT), [docx](https://github.com/dolanmiu/docx) (MIT), [PptxGenJS](https://github.com/gitbrent/PptxGenJS) (MIT), [react-pdf](https://github.com/diegomura/react-pdf) (MIT), [zod](https://github.com/colinhacks/zod) (MIT).

---

The production source is private. I'm happy to walk through it or grant read-only access for interviews: [armansamary@gmail.com](mailto:armansamary@gmail.com)

More work: [github.com/SPRTCS](https://github.com/SPRTCS)

Documentation and excerpts are shared for review only. See [LICENSE](LICENSE).
