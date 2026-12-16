// What: how every long AI request in Campus Companion gets a complete answer
//   or a clean failure. Three parts: per-task budgets, a three-step attempt
//   ladder shared by six routes, and a narrow model fallback in the client.
// Why it is interesting: reasoning models count their hidden reasoning against
//   the completion budget. A long document can end mid-sentence with
//   finish_reason "length" and still look like a success. The routes treat
//   that as a failure, retry with more headroom, and only charge the user's
//   monthly quota when a complete result exists.
// Excerpt, trimmed for reading. From src/lib/ai-config.ts, src/lib/openai.ts
// and src/app/api/apply-master/route.ts.

// ── ai-config.ts ────────────────────────────────────────────────────────────
// Completion budgets include BOTH internal reasoning and visible output.
export function getAIConfig(task: string): AIConfig {
  if (task === "synonyme") {
    return { model: TEXT_MODEL, reasoning_effort: "low", max_completion_tokens: 16_384 };
  }
  if (["chat", "cv-extraction", "uebersetzen", "zitieren"].includes(task)) {
    return { model: TEXT_MODEL, reasoning_effort: "medium", max_completion_tokens: 24_576 };
  }
  const longDocument = ["thesis-master", "hausarbeiten-held", "powerpoint"].includes(task);
  return { model: TEXT_MODEL, reasoning_effort: "high",
           max_completion_tokens: longDocument ? 65_536 : 49_152 };
}

// Retry incomplete outputs on the requested model with more output headroom.
// No silent downgrade for quality reasons – only the API-rejection safety net.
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

// ── openai.ts ───────────────────────────────────────────────────────────────
export const openai = new OpenAI({
  apiKey: process.env.OPENAI_API_KEY,
  // Routes own their bounded retry pipeline (three attempts within 300s).
  timeout: 85_000,
  maxRetries: 0,
});

// A rejected model or parameter is a configuration problem, not a content
// problem. Only then retry once with the previous model.
// Timeouts, 429 and 5xx are NOT caught here.
function isModelRejection(err: unknown): boolean {
  if (!(err instanceof OpenAI.APIError)) return false;
  if (err.status === 404) return true;
  if (err.status === 400 || err.status === 403) {
    const text = `${err.message} ${err.code ?? ""} ${err.param ?? ""}`.toLowerCase();
    return /model|parameter|reasoning|max_completion_tokens|unsupported|not supported|does not exist|access/.test(text);
  }
  return false;
}

// ── apply-master/route.ts ───────────────────────────────────────────────────
const attempt = async (model: string, effort: ReasoningEffort, label: string,
                       maxTokens: number): Promise<AttemptResult> => {
  try {
    const response = await openai.chat.completions.create({
      model,
      messages: [{ role: "system", content: systemPrompt }, { role: "user", content: userPrompt }],
      max_completion_tokens: maxTokens,
      reasoning_effort: effort,
    });
    const raw = response.choices[0]?.message?.content ?? "";
    const finishReason = response.choices[0]?.finish_reason;
    if (finishReason === "length") {
      return { ok: false, reason: "output truncated (finish=length)", rawLength: raw.length, finishReason };
    }
    if (raw.trim().length < 50) {
      return { ok: false, reason: "raw output empty", rawLength: raw.length, finishReason };
    }
    // Both documents must exist and be at least 100 characters long.
    return splitDocuments(raw);
  } catch (err) {
    // API errors fall through as ok: false so the next step gets its chance.
    const msg = err instanceof Error ? err.message : String(err);
    return { ok: false, reason: `API error: ${msg}`, rawLength: 0 };
  }
};

let result: AttemptResult = { ok: false, reason: "No attempt", rawLength: 0 };
for (const [index, config] of getAIAttempts("apply-master").entries()) {
  result = await attempt(config.model, config.reasoning_effort, `terra-${index + 1}`,
                         config.max_completion_tokens);
  if (result.ok) break;
}

if (!result.ok) {
  // All three attempts failed. Do NOT log usage: the user can retry
  // without losing a slot.
  return NextResponse.json({ error: "…" }, { status: 502 });
}

// Log usage only now, when a real result exists.
await prisma.usageLog.create({ data: { userId, toolId: "apply-master" } });
