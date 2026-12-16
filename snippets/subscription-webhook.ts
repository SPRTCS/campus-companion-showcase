// What: the Stripe webhook that keeps per-product subscription plans in sync,
//   plus the generator for the six-month access codes.
// Why it is interesting: Stripe delivers events late, twice, or out of order.
//   A renewal only extends access when the subscription is still active and
//   the invoice is its latest one, and the update never shortens a longer
//   access period that a redeemed code already granted.
// Excerpt, trimmed for reading. Logging removed.
// From src/app/api/checkout/webhook/route.ts and src/lib/stripe.ts.

function productPlanFields(product: string | undefined) {
  switch (product) {
    case "am": return { plan: "amPlan", expiry: "amPlanValidUntil" };
    case "tm": return { plan: "tmPlan", expiry: "tmPlanValidUntil" };
    case "hh": return { plan: "hhPlan", expiry: "hhPlanValidUntil" };
    default:   return { plan: "tcPlan", expiry: "tcPlanValidUntil" };
  }
}

export async function POST(request: Request) {
  const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET?.trim();
  if (!webhookSecret) {
    return NextResponse.json({ error: "Webhook secret nicht konfiguriert." }, { status: 503 });
  }
  const body = await request.text();
  const sig = request.headers.get("stripe-signature");
  if (!sig) return NextResponse.json({ error: "Keine Stripe-Signatur." }, { status: 400 });

  // constructEvent is synchronous crypto verification – no network call
  let event: Stripe.Event;
  try {
    event = stripe.webhooks.constructEvent(body, sig, webhookSecret);
  } catch {
    return NextResponse.json({ error: "Ungültige Signatur." }, { status: 400 });
  }

  try {
    switch (event.type) {
      // Subscription renewed (monthly/yearly auto-renewal)
      case "invoice.payment_succeeded": {
        const invoice = event.data.object as Stripe.Invoice & { subscription?: string };
        const subscription = invoice.parent?.type === "subscription_details"
          ? invoice.parent.subscription_details?.subscription
          : invoice.subscription;
        const subscriptionId = typeof subscription === "string" ? subscription : subscription?.id;
        if (!subscriptionId) break; // One-off invoice

        const sub = await stripeGet(`/subscriptions/${encodeURIComponent(subscriptionId)}`);
        // A delayed event must not reactivate an ended plan or grant an unpaid period.
        if (sub.status !== "active" || sub.latest_invoice !== invoice.id) break;
        const { userId, plan, product } = (sub.metadata as Record<string, string>) ?? {};
        if (!userId || !plan) break;

        if (typeof sub.current_period_end !== "number") throw new Error("Missing subscription period end");
        const periodEnd = new Date(sub.current_period_end * 1000);
        if (periodEnd <= new Date()) break;
        const fields = productPlanFields(product);
        // The same invoice may arrive twice. Preserve longer access from access codes.
        await prisma.user.updateMany({
          where: { id: userId, OR: [{ [fields.expiry]: null }, { [fields.expiry]: { lt: periodEnd } }] },
          data: { [fields.plan]: plan, [fields.expiry]: periodEnd },
        });
        break;
      }

      // Subscription cancelled or payment failed → downgrade to basis
      case "customer.subscription.deleted":
      case "invoice.payment_failed": {
        const obj = event.data.object as { metadata?: Record<string, string> };
        if (!obj.metadata?.userId) break;
        const fields = productPlanFields(obj.metadata.product);
        await prisma.user.update({
          where: { id: obj.metadata.userId },
          data: { [fields.plan]: "basis", [fields.expiry]: null },
        });
        break;
      }
    }
  } catch {
    // A 500 makes Stripe retry the event later.
    return NextResponse.json({ error: "Verarbeitung fehlgeschlagen." }, { status: 500 });
  }
  return NextResponse.json({ received: true });
}

// ── stripe.ts ───────────────────────────────────────────────────────────────
// Uses crypto.randomBytes – NOT Math.random(), which is predictable.
// Format: PREFIX-XXXX-XXXX-XXXX (12 random chars from a 32-char alphabet).
// The alphabet omits O, I, 0, 1 to avoid visual confusion.
export function generateAccessCode(prefix: string): string {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  // 256 % 32 === 0 → zero modulo bias, perfectly uniform distribution
  const bytes = randomBytes(12);
  let part = "";
  for (let i = 0; i < 12; i++) {
    part += chars[bytes[i] % chars.length];
  }
  return `${prefix}-${part.slice(0, 4)}-${part.slice(4, 8)}-${part.slice(8)}`;
}
