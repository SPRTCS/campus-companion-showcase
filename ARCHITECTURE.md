# Campus Companion architecture

Campus Companion is one Next.js 16 application on Vercel. Pages are server components; every AI feature, payment flow and export is a route handler under `/api`. PostgreSQL (Neon, serverless) is reached through Prisma. There is no separate backend service.

## Layout

| Area | What lives there |
|---|---|
| `src/app` top level, `(auth)`, `(legal)` | Public landing and product pages, sign-in, legal pages |
| `src/app/(dashboard)`, `(account)` | Projects, tool history, profile, subscriptions (signed in) |
| `src/app/api/*` | One route handler per product: Apply Master, Thesis Master, Hausarbeiten Held, the 22 Thesis Companion tools, PowerPoint, exports, checkout, webhooks |
| `src/lib/ai-config.ts`, `openai.ts` | Model choice, budgets per task, attempt ladder, model fallback |
| `src/lib/plan-limits.ts` | Quota helpers shared by all products |
| `src/lib/tools/` | Tool catalogue and prompts for Thesis Companion |
| `src/lib/cv`, `export`, `pptx.ts` | CV templates (React PDF), Markdown to DOCX, slide rendering (PptxGenJS) |
| `prisma/schema.prisma` | Nine models: users, auth tables, usage log, projects, tool results, code orders and codes |

## Boundaries

- **Browser to app.** Auth.js v5 with email and password (bcrypt) or Google sign-in. Sessions are JWTs. A proxy redirects signed-out users away from protected pages; every API route checks the session again on its own.
- **App to OpenAI.** Only route handlers talk to the model. The browser never sees an API key or a raw prompt. Streamed tools forward text chunks; document routes return finished documents.
- **App to Stripe.** Checkout sessions are created on the server with server-side prices. Plans change only through signed webhooks, never through a client call.
- **App to Resend.** Transactional email: password reset and access code delivery.

## Data flow: a document request

1. The route reads the user's plan for this product and its expiry. An expired plan counts as Basis.
2. It counts this month's rows in the usage log for the tool and returns 429 when the quota is used up.
3. It validates the input and builds the system and user prompt. Apply Master adds the honesty rules and the self-check; Hausarbeiten Held adds the coaching format.
4. It runs up to three attempts from `getAIAttempts(task)`:
   - attempt 1: the task's reasoning effort and budget ceiling
   - attempt 2: one step lower effort, twice the budget (capped)
   - attempt 3: low effort, the same larger budget
5. An attempt fails on an API error, an empty answer, `finish_reason: "length"`, or a missing or short document part.
6. On success the route writes one usage row and returns the result. After three failures it returns 502 and writes nothing.

```mermaid
sequenceDiagram
  participant U as "Browser"
  participant R as "Route handler"
  participant D as "PostgreSQL"
  participant O as "OpenAI"
  U->>R: "POST profile and posting"
  R->>D: "Plan, expiry, usage this month"
  alt "quota used up"
    R-->>U: "429"
  else "within quota"
    loop "up to three attempts"
      R->>O: "Completion with budget and effort"
      O-->>R: "Text and finish reason"
    end
    alt "complete result"
      R->>D: "Insert usage row"
      R-->>U: "Documents"
    else "all attempts failed"
      R-->>U: "502, no usage row"
    end
  end
```

## Data flow: payments

- **Subscriptions.** Stripe Checkout in subscription mode, with user, plan and product in the metadata. `checkout.session.completed` sets the product's plan and expiry. `invoice.payment_succeeded` re-reads the subscription and extends access only if it is active, the invoice is the latest one, and the new end date is later than the stored one. Cancellation or a failed payment returns the product to Basis.
- **Access codes.** A buyer pays once for a number of six-month codes. The webhook creates the codes and marks the order paid in one transaction, then emails them. If the email fails, the codes still show on the order's success page. A student redeems a code in the app; access extends from the current expiry if a plan is already active.

## Failure modes

| Failure | What happens |
|---|---|
| Output cut off by the token budget | Counts as failed; next attempt with more headroom |
| Model or parameter rejected by the API | One retry with the previous model, logged |
| Timeout, rate limit or server error from OpenAI | Next attempt; after three, 502 without a usage row |
| Stream ends at the token limit | The stream appends a visible "interrupted" note instead of ending silently |
| Webhook secret missing | 503, so Stripe retries later |
| Bad webhook signature | 400, no state change |
| Duplicate or late renewal event | Ignored by the active, latest-invoice and later-expiry checks |
| Processing error in a webhook | 500, so Stripe retries |
| Email provider down | Order still completes; codes remain visible on the success page |

## Security model

- Secrets live in environment variables only. The client bundle carries no keys.
- Passwords are hashed with bcrypt. Google sign-in uses Auth.js's Prisma adapter.
- Every API route re-checks the session. Project reads and writes filter by the signed-in user's ID, and a result is linked to a project only if that project belongs to the user.
- Prices are fixed on the server. The pricing check script asserts that a price sent by the client is ignored.
- Access codes come from a cryptographic random source and have about 60 bits of entropy.
- Plan changes come only from verified Stripe events, never from the browser.
- Uploaded files are parsed in memory to extract text and are not stored as files.

## Deliberately left out

Prompts for the 22 Thesis Companion tools, the full schema, internal routes, quota values and deployment details are not part of this showcase.
