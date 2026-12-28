import { createHmac, timingSafeEqual, randomUUID } from "node:crypto";
import { validUid } from "./firebase.mjs";
import { plans } from "./plans.mjs";
import { expiresAt } from "./credits.mjs";

export function checkoutReady(env) {
  return !!(env.RAZORPAY_KEY_ID && env.RAZORPAY_KEY_SECRET && env.RAZORPAY_WEBHOOK_SECRET);
}
export function authentic(raw, signature, secret) {
  if (!secret || typeof signature !== "string" || !/^[0-9a-f]{64}$/i.test(signature)) return false;
  const expected = createHmac("sha256", secret).update(raw).digest();
  return timingSafeEqual(expected, Buffer.from(signature, "hex"));
}
const validOrder = (id) => typeof id === "string" && /^order_[a-zA-Z0-9]{1,64}$/.test(id);
const validPayment = (id) => typeof id === "string" && /^pay_[a-zA-Z0-9]{1,64}$/.test(id);

async function razorpay(env, fetchImpl, path, body) {
  const auth = Buffer.from(env.RAZORPAY_KEY_ID + ":" + env.RAZORPAY_KEY_SECRET).toString("base64");
  const res = await fetchImpl("https://api.razorpay.com/v1/" + path, {
    method: body ? "POST" : "GET",
    headers: { Authorization: "Basic " + auth, "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(10000),
    redirect: "error",
  });
  if (!res.ok) throw new Error("Checkout unavailable");
  return res.json();
}

export async function createOrder({ env, db, uid, pack, fetchImpl, now }) {
  const plan = plans.find((p) => p.id === pack);
  if (!plan || !checkoutReady(env)) return null;
  const wallet = db.ref("aiAccounts").child(uid);
  const existing = (await wallet.once("value")).val();
  const response = (orderId) => ({ orderId, keyId: env.RAZORPAY_KEY_ID, amount: plan.amount, currency: "INR" });
  if (pack === "trial") {
    if (existing?.trialUsed) return null;
    if (existing?.trialOrder) return response(existing.trialOrder);
  }
  const order = await razorpay(env, fetchImpl, "orders", {
    amount: plan.amount,
    currency: "INR",
    receipt: randomUUID(),
    partial_payment: false,
  });
  if (!validOrder(order.id) || order.amount !== plan.amount || order.currency !== "INR")
    throw new Error("Invalid order");
  await db.ref("aiOrders").child(order.id).set({ uid, plan, createdAt: now });
  if (pack !== "trial") return response(order.id);
  // Concurrent checkouts for the one-time trial must all open the same order.
  const result = await wallet.transaction((account) => {
    if (account?.trialUsed) return;
    return { ...account, trialOrder: account?.trialOrder ?? order.id };
  });
  return result.committed ? response(result.snapshot.val().trialOrder) : null;
}

// Both the signed webhook and checkout callback use the same atomic, order-keyed grant.
export async function grantPayment(db, payment, now, expectedUid) {
  const orderId = payment?.order_id;
  if (
    !validOrder(orderId) ||
    !validPayment(payment.id) ||
    payment.status !== "captured" ||
    payment.currency !== "INR" ||
    payment.amount_refunded > 0
  )
    return false;
  const orderRef = db.ref("aiOrders").child(orderId);
  const order = (await orderRef.once("value")).val();
  if (!validUid(order?.uid) || (expectedUid && order.uid !== expectedUid) || payment.amount !== order.plan.amount)
    return false;
  if (order.fulfilled) return order.fulfilled === payment.id;
  const plan = order.plan;
  const wallet = db.ref("aiAccounts").child(order.uid);
  const result = await wallet.transaction((account) => {
    if (account === null && plan.id === "trial") return null;
    if (account?.passes?.[orderId]) return account;
    if (plan.id === "trial" && (account.trialUsed || account.trialOrder !== orderId)) return;
    const pass = {
      pack: plan.id,
      remaining: plan.credits,
      startsAt: now,
      expiresAt: expiresAt(now, plan.months),
      paymentId: payment.id,
    };
    return {
      ...account,
      trialUsed: plan.id === "trial" || !!account?.trialUsed,
      passes: { ...account?.passes, [orderId]: pass },
    };
  });
  if (!result.committed || result.snapshot.val()?.passes?.[orderId]?.paymentId !== payment.id) return false;
  await db.ref("users").child(order.uid).child("plan").set("paid");
  await orderRef.child("fulfilled").set(payment.id);
  return true;
}

export async function confirmOrder({ db, uid, env, fetchImpl, body, now }) {
  const { orderId, paymentId, signature } = body;
  if (
    !validOrder(orderId) ||
    !validPayment(paymentId) ||
    !authentic(orderId + "|" + paymentId, signature, env.RAZORPAY_KEY_SECRET)
  )
    return false;
  const payment = await razorpay(env, fetchImpl, "payments/" + paymentId);
  if (payment.id !== paymentId || payment.order_id !== orderId) return false;
  return grantPayment(db, payment, now, uid);
}
