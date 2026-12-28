// One-time, operator-run import. Never invoked by the web app or Netlify build.
import { deleteApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
import { fileURLToPath } from "node:url";
import { services, validUid } from "../server/firebase.mjs";

function check(condition) {
  if (!condition) throw new Error("Review the legacy account before importing");
}

const text = (v, max, min = 0) => typeof v === "string" && v.length >= min && v.length <= max;
const amount = (v, max = 1e9) => Number.isFinite(v) && v >= 0 && v <= max;
const count = (v, max) => Number.isSafeInteger(v) && amount(v, max);

export function convertShop(user, profile, collections) {
  const mail = user.email || profile.email;
  const phone = user.phoneNumber || profile.ownerPhone || profile.phone;
  const createdAt =
    profile.createdAt?.toMillis?.() ?? Date.parse(profile.createdAt || user.metadata?.creationTime);
  check(text(mail, 254) && /^[^@ ]+@[^@ ]+[.][^@ ]+$/.test(mail));
  check(text(profile.ownerName, 100, 1) && text(profile.shopName, 150, 1) && Number.isSafeInteger(createdAt));
  check(!phone || (typeof phone === "string" && /^[+]?[0-9]{10,15}$/.test(phone)));
  const info = {
    mail,
    name: profile.ownerName,
    shop: profile.shopName,
    createdAt,
    lowStockLimit: profile.lowStockLimit ?? 8,
    ...(phone ? { ownerPhone: phone } : {}),
  };
  check(count(info.lowStockLimit, 999) && info.lowStockLimit > 0);
  for (const [field, max] of Object.entries({ businessType: 100, city: 100, address: 500 })) {
    if (profile[field] == null) continue;
    check(text(profile[field], max));
    info[field] = profile[field];
  }
  const data = {};
  for (const [name, docs] of Object.entries(collections)) {
    if (!docs.length) continue;
    data[name] = Object.fromEntries(
      docs.map((doc) => {
        check(validUid(doc.id));
        const v = doc.data();
        if (name === "products") {
          check(text(v.name, 99, 1) && amount(v.price) && count(v.stock) && count(v.unitsSold));
          check(text(v.category ?? "", 99) && text(v.emoji ?? "", 24));
          return [
            doc.id,
            {
              name: v.name,
              category: v.category ?? "",
              price: v.price,
              stock: v.stock,
              unitsSold: v.unitsSold,
              ...(v.emoji ? { emoji: v.emoji } : {}),
            },
          ];
        }
        if (name === "customers") {
          check(text(v.name, 99, 1) && text(v.phone ?? "", 24) && amount(v.due));
          return [doc.id, { name: v.name, phone: v.phone ?? "", due: v.due }];
        }
        check(name === "salesDays" && /^\d{4}-\d{2}-\d{2}$/.test(doc.id) && doc.id === v.date);
        check(amount(v.amount, Number.MAX_SAFE_INTEGER) && count(v.units, Number.MAX_SAFE_INTEGER));
        return [doc.id, { date: v.date, amount: v.amount, units: v.units }];
      }),
    );
  }
  // Legacy profiles were writable by the owner. Never trust a plan or role from them.
  return { info, plan: "free", data };
}

export async function copyShop(user, source, db, apply) {
  check(validUid(user.uid));
  const target = db.ref("users").child(user.uid);
  if ((await target.once("value")).exists()) return "existing";
  const old = source.collection("users").doc(user.uid);
  const profile = await old.collection("meta").doc("profile").get();
  const groups = ["products", "customers", "salesDays"];
  const entries = await Promise.all(groups.map(async (name) => [name, (await old.collection(name).get()).docs]));
  const key = (await source.collection("userApiKeys").doc(user.uid).get()).data();
  if (!profile.exists && !key && entries.every(([, docs]) => !docs.length)) return "empty";
  check(profile.exists);
  const shop = convertShop(user, profile.data(), Object.fromEntries(entries));
  if (key) check(["ciphertext", "iv", "tag"].every((field) => text(key[field], 512, 1)));
  if (!apply) return "ready";

  // Insert only at empty paths, including when a new record arrives after the initial check.
  if (key) {
    const { ciphertext, iv, tag } = key;
    await db
      .ref("userApiKeys")
      .child(user.uid)
      .transaction((current) => (current === null ? { ciphertext, iv, tag } : undefined));
  }
  const result = await target.transaction((current) => (current === null ? shop : undefined));
  return result.committed ? "imported" : "existing";
}

async function main() {
  const args = process.argv.slice(2);
  const apply = args.includes("--apply");
  const uid = args.find((a) => a.startsWith("--uid="))?.slice(6);
  if (args.includes("--all") === !!uid || args.length !== (apply ? 2 : 1) || (uid && !validUid(uid))) {
    throw new Error("Use --all or --uid=UID and optionally --apply");
  }
  const { app, auth, db } = services(process.env);
  try {
    const source = getFirestore(app);
    const totals = { ready: 0, imported: 0, existing: 0, empty: 0, review: 0 };
    let pageToken;
    do {
      const page = uid ? { users: [await auth.getUser(uid)] } : await auth.listUsers(100, pageToken);
      for (const user of page.users) {
        try {
          totals[await copyShop(user, source, db, apply)]++;
        } catch {
          totals.review++;
          console.error("Review Firebase Auth UID", user.uid);
        }
      }
      pageToken = page.pageToken;
    } while (pageToken);
    console.log(apply ? "Import" : "Dry run", totals);
    if (totals.review) process.exitCode = 1;
  } finally {
    await deleteApp(app);
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch(() => {
    console.error("Import stopped. Check --uid=UID or --all, Firebase configuration and permissions.");
    process.exitCode = 1;
  });
}
