import { createHash, createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { cert, getApps, initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { FieldPath, getFirestore } from "firebase-admin/firestore";
import { answerQuestion, inScope, REFUSAL, MODEL } from "../../server/shop.mjs";

function services(env) {
  const app =
    getApps().find((a) => a.name === "ganvo") ??
    initializeApp(
      {
        credential: cert({
          projectId: env.FIREBASE_PROJECT_ID,
          clientEmail: env.FIREBASE_CLIENT_EMAIL,
          privateKey: env.FIREBASE_PRIVATE_KEY?.replace(/\\n/g, "\n"),
        }),
      },
      "ganvo",
    );
  return { auth: getAuth(app), db: getFirestore(app) };
}

function vaultKey(env) {
  const key = Buffer.from(env.GANVO_KEY_SECRET || "", "base64");
  if (key.length !== 32) throw new Error("Key storage unavailable");
  return key;
}

// Random IV per write. Authenticating the account ID prevents moving ciphertext between users.
function seal(value, uid, env) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", vaultKey(env), iv);
  cipher.setAAD(Buffer.from(uid));
  const encrypted = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  return {
    ciphertext: encrypted.toString("base64"),
    iv: iv.toString("base64"),
    tag: cipher.getAuthTag().toString("base64"),
  };
}

function open(record, uid, env) {
  const cipher = createDecipheriv("aes-256-gcm", vaultKey(env), Buffer.from(record.iv, "base64"));
  cipher.setAAD(Buffer.from(uid));
  cipher.setAuthTag(Buffer.from(record.tag, "base64"));
  return Buffer.concat([cipher.update(Buffer.from(record.ciphertext, "base64")), cipher.final()]).toString(
    "utf8",
  );
}

async function reserve(db, uid, now) {
  const ref = db.collection("rateLimits").doc(uid);
  return db.runTransaction(async (tx) => {
    const previous = (await tx.get(ref)).data()?.timestamps ?? [];
    const times = previous.filter((t) => t > now - 60000);
    if (times.length >= 10) return Math.max(1, Math.ceil((times[0] + 60000 - now) / 1000));
    times.push(now);
    times.sort((a, b) => a - b);
    tx.set(ref, { timestamps: times, count: times.length, windowStart: times[0] });
    return 0;
  });
}

function validOrigin(origin, env) {
  const allowed = [env.URL, ...(env.ALLOWED_ORIGINS || "").split(",")];
  if (env.NETLIFY_DEV === "true" || env.CONTEXT === "dev") allowed.push("http://localhost:8888");
  return allowed.some((value) => {
    if (!value?.trim()) return false;
    try {
      return new URL(value.trim()).origin === origin && origin !== "null";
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
      Vary: "Origin",
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, Authorization",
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
      const { auth, db } = connect(env);
      let uid;
      try {
        ({ uid } = await auth.verifyIdToken(token));
      } catch {
        return unauthorized();
      }
      if (typeof uid !== "string" || !uid || uid.includes("/") || uid.length > 128) return unauthorized();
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
      if (!body || typeof body !== "object" || Array.isArray(body))
        return fail(400, "Invalid request.", "body");
      const action = body.action ?? "ask";
      const keyRef = db.collection("userApiKeys").doc(uid);
      if (action === "keyStatus") return reply(200, { hasKey: (await keyRef.get()).exists }, "key_status");
      if (action === "saveKey") {
        const value = typeof body.apiKey === "string" ? body.apiKey.trim() : "";
        if (!/^[A-Za-z0-9_-]{20,160}$/.test(value))
          return fail(400, "Enter a valid Gemini API key.", "invalid_key");
        await keyRef.set(seal(value, uid, env));
        return reply(200, { hasKey: true }, "key_saved");
      }
      if (action === "removeKey") {
        await keyRef.delete();
        return reply(200, { hasKey: false }, "key_removed");
      }
      if (action !== "ask" || Object.keys(body).some((k) => !["question", "action"].includes(k))) {
        return fail(400, "Only a question is accepted.", "unexpected_input");
      }
      const question = typeof body.question === "string" ? body.question.trim() : "";
      if (!question || question.length > 2000)
        return fail(400, "Enter a question up to 2,000 characters.", "question");
      const retry = await reserve(db, uid, clock());
      if (retry) {
        headers["Retry-After"] = String(retry);
        return fail(429, "You can ask 10 questions per minute. Please wait a moment.", "rate_limit");
      }
      if (!inScope(question)) return reply(200, { answer: REFUSAL }, "outside_scope");
      const record = await keyRef.get();
      if (!record.exists)
        return fail(409, "Add your Gemini API key in Ganvo to ask a question.", "missing_key");
      const key = open(record.data(), uid, env);
      const owner = db.collection("users").doc(uid);
      const [profile, products, days] = await Promise.all([
        owner.collection("meta").doc("profile").get(),
        owner.collection("products").limit(200).get(),
        owner.collection("salesDays").orderBy(FieldPath.documentId(), "desc").limit(90).get(),
      ]);
      const result = await answerQuestion({
        question,
        key,
        products: products.docs,
        lowStockLimit: profile.data()?.lowStockLimit,
        days: days.docs,
        fetchImpl,
        sleep,
        now: clock(),
      });
      if (result.error) return fail(result.status, result.error, result.code);
      const metrics = result.model ? { model: MODEL, tokens: result.tokens } : {};
      return reply(200, { answer: result.answer, model: result.model }, result.code, metrics);
    } catch {
      return fail(503, "AI service is temporarily unavailable.", "service_failure");
    }
  };
}

export default createHandler();
