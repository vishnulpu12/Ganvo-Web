import { services } from "../../server/firebase.mjs";
import { authentic, grantPayment } from "../../server/checkout.mjs";

export function createWebhook({ env = process.env, connect = services, clock = Date.now } = {}) {
  return async (req) => {
    const reply = (status) => new Response(null, { status });
    if (req.method !== "POST") return reply(405);
    if (Number(req.headers.get("content-length")) > 262144) return reply(413);
    const raw = await req.text();
    if (Buffer.byteLength(raw) > 262144) return reply(413);
    if (!authentic(raw, req.headers.get("x-razorpay-signature"), env.RAZORPAY_WEBHOOK_SECRET)) return reply(401);
    let event;
    try {
      event = JSON.parse(raw);
    } catch {
      return reply(400);
    }
    if (event?.event !== "payment.captured") return reply(204);
    try {
      const { db } = connect(env);
      await grantPayment(db, event.payload?.payment?.entity, clock());
      return reply(204);
    } catch {
      return reply(503);
    }
  };
}
export default createWebhook();
