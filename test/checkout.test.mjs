import test from "node:test";
import assert from "node:assert/strict";
import { createHmac, randomBytes } from "node:crypto";
import { createHandler } from "../netlify/functions/ask-ai.mjs";
import { createWebhook } from "../netlify/functions/razorpay-webhook.mjs";
import { expiresAt, holdCredit, settleCredit, summary } from "../server/credits.mjs";
import { plans } from "../server/plans.mjs";

const sign = (key, text) => createHmac("sha256", key).update(text).digest("hex");
const secret = () => randomBytes(32).toString("hex");
const now = Date.parse("2028-01-31T10:30:00+05:30");

function fixture() {
  const env = {
    GEMINI_API_KEY: secret(),
    RAZORPAY_KEY_ID: "rzp_test_public",
    RAZORPAY_KEY_SECRET: secret(),
    RAZORPAY_WEBHOOK_SECRET: secret(),
  };
  const data = { users: { A: { plan: "free" }, B: { plan: "free" } } };
  let queue = Promise.resolve();
  function ref(path) {
    const keys = path.split("/");
    const value = () => structuredClone(keys.reduce((o, key) => o?.[key], data) ?? null);
    const set = (obj) => {
      const target = keys.slice(0, -1).reduce((o, key) => (o[key] ??= {}), data);
      target[keys.at(-1)] = structuredClone(obj);
    };
    return {
      child: (k) => ref(path + "/" + k),
      set,
      once: async () => ({ val: value }),
      transaction(fn) {
        queue = queue.then(() => {
          const next = fn(value());
          if (next !== undefined) set(next);
          const snapshot = value();
          return { committed: next !== undefined, snapshot: { val: () => snapshot } };
        });
        return queue;
      },
    };
  }
  const connect = () => ({ db: { ref }, auth: { verifyIdToken: async (uid) => ({ uid }) } });
  let counter = 0;
  const payments = new Map();
  const calls = [];
  const handler = createHandler({
    env,
    connect,
    clock: () => now,
    log: () => {},
    fetchImpl: async (url, opts) => {
      assert.ok(url.startsWith("https://api.razorpay.com/v1/"));
      calls.push(url);
      if (url.endsWith("/orders")) {
        const id = "order_" + ++counter;
        const { amount, currency } = JSON.parse(opts.body);
        payments.set("pay_" + counter, {
          order_id: id,
          id: "pay_" + counter,
          status: "captured",
          amount,
          currency,
        });
        return Response.json({ id, amount, currency });
      }
      return Response.json(payments.get(url.split("/").at(-1)));
    },
  });
  const webhook = createWebhook({ env, connect, clock: () => now });
  async function send(body, uid = "A") {
    const res = await handler(
      new Request("https://example.test/ask-ai", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: "Bearer " + uid },
        body: JSON.stringify(body),
      }),
    );
    const json = await res.json();
    for (const key of [env.GEMINI_API_KEY, env.RAZORPAY_KEY_SECRET, env.RAZORPAY_WEBHOOK_SECRET]) {
      if (key) assert.ok(!JSON.stringify(json).includes(key));
    }
    return { status: res.status, ...json };
  }
  const order = (pack) => send({ action: "createOrder", pack });
  const confirm = (n = 1, uid = "A", override = {}) =>
    send(
      {
        action: "confirmOrder",
        orderId: "order_" + n,
        paymentId: "pay_" + n,
        signature: sign(env.RAZORPAY_KEY_SECRET, "order_" + n + "|pay_" + n),
        ...override,
      },
      uid,
    );
  async function hook(payment, ok = true) {
    const raw = JSON.stringify({ event: "payment.captured", payload: { payment: { entity: payment } } });
    const signature = sign(ok ? env.RAZORPAY_WEBHOOK_SECRET : "wrong", raw);
    return (
      await webhook(
        new Request("https://example.test/webhook", {
          method: "POST",
          headers: { "x-razorpay-signature": signature },
          body: raw,
        }),
      )
    ).status;
  }
  return { ref, data, env, payments, calls, order, send, confirm, hook };
}

test("paise, plan duration and credits are fixed on the server, credentials stay private", async () => {
  const { order, send, calls, env } = fixture();
  assert.deepEqual(
    plans.map((p) => [p.amount, p.credits]),
    [
      [100, 1],
      [9900, 100],
      [100000, 1200],
    ],
  );
  assert.equal(expiresAt(now, 0), now + 86400000);
  assert.equal(expiresAt(now, 1), Date.parse("2028-02-29T10:30:00+05:30"));
  assert.equal(expiresAt(expiresAt(now, 1), 12), Date.parse("2029-02-28T10:30:00+05:30"));
  assert.equal((await send({ action: "createOrder", pack: "month", amount: 1 })).status, 400);
  assert.equal((await order("lifetime")).status, 400);
  assert.equal(calls.length, 0);
  for (const plan of plans) {
    const result = await order(plan.id);
    assert.equal(result.amount, plan.amount);
    assert.equal(result.currency, "INR");
    assert.equal(result.keyId, env.RAZORPAY_KEY_ID);
  }
  delete env.RAZORPAY_WEBHOOK_SECRET;
  assert.equal((await order("month")).status, 503);
  assert.equal((await send({ action: "aiStatus" })).checkout, false);
});

test("forged signatures, mismatched users, pending payments, incorrect amounts and currencies give no credits", async () => {
  const { data, confirm, order, payments, hook } = fixture();
  await order("year");
  const payment = payments.get("pay_1");
  assert.equal(await hook(payment, false), 401);
  assert.equal((await confirm(1, "B")).status, 409);
  assert.equal((await confirm(1, "A", { signature: "bad" })).status, 409);
  for (const patch of [
    { currency: "USD" },
    { status: "authorized" },
    { amount: 100 },
    { order_id: "order_unknown" },
    { amount_refunded: 1 },
  ]) {
    await hook({ ...payment, ...patch });
    payments.set("pay_1", { ...payment, ...patch });
    assert.equal((await confirm()).status, 409);
  }
  assert.equal(data.users.A.plan, "free");
  assert.equal(data.users.B.plan, "free");
  assert.equal(data.aiAccounts, undefined);
});

test("webhook and callback credit one trial exactly once, replay never restores a used credit", async () => {
  const { data, confirm, order, hook, payments, ref } = fixture();
  const [a, b] = await Promise.all([order("trial"), order("trial")]);
  assert.equal(a.orderId, b.orderId);
  const number = a.orderId.split("_")[1];
  const payment = payments.get("pay_" + number);
  await Promise.all([hook(payment), confirm(number), hook(payment)]);
  assert.equal(data.users.A.plan, "paid");
  assert.equal(data.users.B.plan, "free");
  assert.equal((await order("trial")).status, 409);
  const wallet = ref("aiAccounts/A");
  const id = await holdCredit(wallet, now);
  assert.ok(id);
  assert.equal(await holdCredit(wallet, now), null);
  await settleCredit(wallet, id, true);
  assert.equal(await hook(payment), 204);
  assert.equal((await confirm(number)).credits, 0);
  assert.equal(data.aiAccounts.A.passes[a.orderId].remaining, 0);
  assert.equal(await holdCredit(wallet, now), null);
});

test("prepaid credits spend earliest expiry first, release stale holds and expire independently", async () => {
  const { order, confirm, ref, data } = fixture();
  await order("year");
  await confirm();
  await order("month");
  assert.equal((await confirm(2)).credits, 1300);
  const wallet = ref("aiAccounts/A");
  const id = await holdCredit(wallet, now);
  assert.equal(data.aiAccounts.A.holds[id].orderId, "order_2");
  assert.equal(summary(data.aiAccounts.A, now, true).credits, 1299);
  assert.equal(summary(data.aiAccounts.A, now + 121000, true).credits, 1300);
  assert.equal(summary(data.aiAccounts.A, expiresAt(now, 1), true).credits, 1200);
  assert.equal(summary(data.aiAccounts.A, expiresAt(now, 12), true).paid, false);
});

test("status and confirmation have separate limits and required App Check fails closed", async () => {
  const { send, env } = fixture();
  for (let i = 0; i < 60; i++) assert.equal((await send({ action: "aiStatus" })).status, 200);
  assert.equal((await send({ action: "aiStatus" })).status, 429);
  for (let i = 0; i < 10; i++) assert.equal((await send({ action: "confirmOrder" })).status, 409);
  assert.equal((await send({ action: "confirmOrder" })).status, 429);
  env.GANVO_REQUIRE_APP_CHECK = "true";
  assert.equal((await send({ action: "aiStatus" })).status, 401);
});
