import { getAppCheck } from "firebase-admin/app-check";
import { createHash } from "node:crypto";
import { services, validUid } from "../../server/firebase.mjs";
import { answerQuestion, inScope, REFUSAL, MODEL } from "../../server/shop.mjs";

import { plans } from "../../server/plans.mjs";
import { summary, holdCredit, settleCredit } from "../../server/credits.mjs";
import { checkoutReady, createOrder, confirmOrder } from "../../server/checkout.mjs";

async function reserve(db, uid, now, path = "rateLimits", maximum = 10) {
  const ref = db.ref(path).child(uid);
  const result = await ref.transaction((previous) => {
    const times = (previous?.timestamps ?? []).filter((t) => t > now - 60000);
    if (times.length >= maximum) return;
    times.push(now);
    times.sort((a, b) => a - b);
    return { timestamps: times, count: times.length, windowStart: times[0] };
  });
  if (result.committed) return 0;
  return Math.max(1, Math.ceil((result.snapshot.val().windowStart + 60000 - now) / 1000));
}

function rows(snapshot) {
  const values = [];
  snapshot.forEach((entry) => {
    values.push({ ...entry.val(), id: entry.key });
  });
  return values;
}

function validOrigin(origin, env) {
  const allowed = [env.URL, ...(env.ALLOWED_ORIGINS || "").split(",")];
  if (env.NETLIFY_DEV === "true" || env.CONTEXT === "dev") allowed.push("http://localhost:8888");
  return allowed.some((value) => {
    if (!value?.trim()) return false;
    try {
      const url = new URL(value.trim());
      const local = env.NETLIFY_DEV === "true" || env.CONTEXT === "dev";
      return url.origin === origin && (url.protocol === "https:" || (local && url.protocol === "http:"));
    } catch {
      return false;
    }
  });
}

export function createHandler({
  env = process.env,
  connect = services,
  fetchImpl = fetch,
  clock = Date.now,
  sleep,
  log = console.log,
} = {}) {
  return async (req) => {
    const start = clock();
    let uidHash = null;
    const origin = req.headers.get("origin");
    const headers = {
      "Cache-Control": "no-store",
      "Content-Type": "application/json",
      "X-Content-Type-Options": "nosniff",
      "Strict-Transport-Security": "max-age=31536000",
      Vary: "Origin",
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Firebase-AppCheck",
    };
    function reply(status, body, code, metrics = {}) {
      log(
        JSON.stringify({
          ts: new Date(start).toISOString(),
          level: status >= 500 ? "error" : status >= 400 ? "warn" : "info",
          uidHash,
          endpoint: "ask-ai",
          code,
          latencyMs: clock() - start,
          message: code,
          status,
          ...metrics,
        }),
      );
      return new Response(body === null ? null : JSON.stringify(body), { status, headers });
    }
    const fail = (status, error, code) => reply(status, { error }, code);
    const unauthorized = () => fail(401, "Please sign in again.", "auth_required");
    if (origin !== null) {
      if (!validOrigin(origin, env)) return fail(403, "Origin not allowed.", "origin_denied");
      headers["Access-Control-Allow-Origin"] = origin;
    }
    if (req.method === "OPTIONS") return reply(204, null, "preflight");
    if (req.method !== "POST") return fail(405, "Method not allowed.", "method");
    const token = /^Bearer ([^\s]+)$/i.exec(req.headers.get("authorization") || "")?.[1];
    if (!token) return unauthorized();
    try {
      const { auth, db, app } = connect(env);
      if (env.GANVO_REQUIRE_APP_CHECK === "true") {
        const proof = req.headers.get("X-Firebase-AppCheck");
        if (!proof) return unauthorized();
        try {
          const claims = await getAppCheck(app).verifyToken(proof);
          if (claims.appId !== "1:328974456252:web:ad15be7c21d34ee19487b9") return unauthorized();
        } catch {
          return unauthorized();
        }
      }
      let uid;
      try {
        ({ uid } = await auth.verifyIdToken(token));
      } catch {
        return unauthorized();
      }
      if (!validUid(uid)) return unauthorized();
      uidHash = createHash("sha256").update(uid).digest("hex").slice(0, 8);
      if (!/^application\/json(?:;|$)/i.test(req.headers.get("content-type") || "")) {
        return fail(415, "Please send JSON.", "content_type");
      }
      const tooLarge = () => fail(413, "Request too large.", "size");
      if (Number(req.headers.get("content-length")) > 16384) return tooLarge();
      const text = await req.text();
      if (Buffer.byteLength(text) > 16384) return tooLarge();
      let body;
      try {
        body = JSON.parse(text);
      } catch {
        return fail(400, "Invalid JSON.", "json");
      }
      if (!body || typeof body !== "object" || Array.isArray(body)) return fail(400, "Invalid request.", "body");
      const action = body.action ?? "ask";
      const owner = db.ref("users").child(uid);
      const wallet = db.ref("aiAccounts").child(uid);
      const key = env.GEMINI_API_KEY?.trim();
      const serverPlan = async () => (await owner.child("plan").once("value")).val();
      const status = async () => {
        const [account, plan] = await Promise.all([wallet.once("value"), serverPlan()]);
        return {
          ...summary(account.val(), clock(), plan === "paid"),
          plans,
          checkout: checkoutReady(env) && !!key,
          ready: !!key,
        };
      };
      if (action === "aiStatus" || action === "confirmOrder") {
        const isStatus = action === "aiStatus";
        const wait = await reserve(db, uid, clock(), isStatus ? "statusLimits" : "confirmationLimits", isStatus ? 60 : 10);
        if (wait) {
          headers["Retry-After"] = String(wait);
          return fail(429, "Please wait before trying again.", "rate_limit");
        }
      }
      if (action === "aiStatus") return reply(200, await status(), "ai_status");
      if (action === "createOrder") {
        if (!key || !checkoutReady(env)) return fail(503, "Checkout is not available yet.", "checkout_disabled");
        if (
          Object.keys(body).some((k) => !["action", "pack"].includes(k)) ||
          !plans.some((p) => p.id === body.pack)
        )
          return fail(400, "Select a valid plan.", "bad_plan");
        if (!["free", "paid"].includes(await serverPlan()))
          return fail(403, "Finish shop setup first.", "incomplete_profile");
        if (await reserve(db, uid, clock(), "checkoutLimits"))
          return fail(429, "Please wait before trying again.", "checkout_limit");
        const order = await createOrder({ env, db, uid, pack: body.pack, fetchImpl, now: clock() });
        if (!order) return fail(409, "This trial has already been used.", "trial_used");
        return reply(200, order, "created_order");
      }
      if (action === "confirmOrder") {
        if (!(await confirmOrder({ db, uid, env, fetchImpl, body, now: clock() })))
          return fail(409, "Payment is not confirmed yet. Check your balance before paying again.", "unconfirmed");
        return reply(200, await status(), "paid_order");
      }
      if (action !== "ask" || Object.keys(body).some((k) => !["question", "action"].includes(k))) {
        return fail(400, "Only a question is accepted.", "unexpected_input");
      }
      const question = typeof body.question === "string" ? body.question.trim() : "";
      if (!question || question.length > 2000)
        return fail(400, "Enter a question up to 2,000 characters.", "question");
      if ((await serverPlan()) !== "paid")
        return fail(403, "Choose a Ganvo AI plan to chat. Quick Queries are free.", "plan_required");
      const retry = await reserve(db, uid, clock());
      if (retry) {
        headers["Retry-After"] = String(retry);
        return fail(429, "You can ask 10 questions per minute. Please wait a moment.", "rate_limit");
      }
      if (!inScope(question)) return reply(200, { answer: REFUSAL }, "outside_scope");
      if (!key) return fail(503, "AI service is temporarily unavailable.", "ai_unavailable");
      const hold = await holdCredit(wallet, clock());
      if (!hold) return fail(402, "No active credits. Buy a plan or use Quick Queries.", "credits_required");
      let result, account;
      try {
        const [limit, products, days] = await Promise.all([
          owner.child("info/lowStockLimit").once("value"),
          owner.child("data/products").orderByKey().limitToFirst(200).once("value"),
          owner.child("data/salesDays").orderByKey().limitToLast(90).once("value"),
        ]);
        result = await answerQuestion({
          question,
          key,
          products: rows(products),
          lowStockLimit: limit.val(),
          days: rows(days),
          fetchImpl,
          sleep,
          now: clock(),
        });
      } finally {
        account = await settleCredit(wallet, hold, result?.code === "report");
      }
      if (result.error) return fail(result.status, result.error, result.code);
      const metrics = result.model ? { model: MODEL, tokens: result.tokens } : {};
      return reply(
        200,
        { answer: result.answer, model: result.model, ...summary(account, clock(), true) },
        result.code,
        metrics,
      );
    } catch {
      return fail(503, "AI service is temporarily unavailable.", "service_failure");
    }
  };
}

export default createHandler();
