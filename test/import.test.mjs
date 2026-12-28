import test from "node:test";
import assert from "node:assert/strict";
import { convertShop, copyShop } from "../scripts/import-firestore.mjs";
import { validUid } from "../server/firebase.mjs";

const user = { uid: "A", email: "verified@example.test" };
const profile = {
  ownerName: "Rita",
  shopName: "Corner shop",
  email: "old@example.test",
  ownerPhone: "9876543210",
  createdAt: "2026-03-01T00:00:00.000Z",
  plan: "paid",
};
const product = { name: "Bread", stock: 8, price: 20, unitsSold: 3 };
const key = { iv: "iv", ciphertext: "sealed", tag: "tag" };
const doc = (id, fields) => ({ id, exists: true, data: () => fields });

test("import keeps account and ledger fields, ignores self-assigned privileges", () => {
  const result = convertShop(user, profile, {
    products: [doc("sku", product)],
    salesDays: [doc("2026-04-01", { date: "2026-04-01", units: 3, amount: 60 })],
    customers: [doc("c1", { name: "Omar", due: 15, phone: "" })],
  });
  assert.equal(result.info.mail, user.email);
  assert.equal(result.info.name, profile.ownerName);
  assert.equal(result.info.shop, profile.shopName);
  assert.equal(result.info.createdAt, Date.parse(profile.createdAt));
  assert.equal(result.plan, "free");
  assert.equal(result.info.plan, undefined);
  assert.equal(result.data.products.sku.stock, 8);
  assert.equal(result.data.salesDays["2026-04-01"].amount, 60);
  assert.equal(result.data.customers.c1.due, 15);
});

test("invalid paths and unvalidated legacy values are rejected", () => {
  for (const id of ["", "a/b", "a.b", "a$", "a#", "a[", "a]", "a\x00", "a\x7f"]) assert.equal(validUid(id), false);
  assert.throws(() => convertShop(user, profile, { products: [doc("sku", { ...product, stock: -1 })] }));
  assert.throws(() => convertShop(user, profile, { products: [doc("sku.x", product)] }));
  assert.throws(() => convertShop(user, { ...profile, ownerName: "" }, {}));
});

test("import defaults to dry run, skips existing shops and never replaces a newer key", async () => {
  const sourceDocs = {
    "users/A/meta/profile": doc("profile", profile),
    "users/A/products": { docs: [doc("sku", product)] },
    "userApiKeys/A": doc("A", key),
  };
  function collection(name) {
    return {
      doc: (id) => ({
        collection: (sub) => collection(name + "/" + id + "/" + sub),
        get: () => sourceDocs[name + "/" + id],
      }),
      get: () => sourceDocs[name] ?? { docs: [] },
    };
  }
  const records = new Map();
  const db = {
    ref: (name) => ({
      child: (id) => {
        const path = name + "/" + id;
        return {
          once: () => ({ exists: () => records.has(path) }),
          transaction(fn) {
            const value = fn(records.get(path) ?? null);
            if (value !== undefined) records.set(path, value);
            return { committed: value !== undefined };
          },
        };
      },
    }),
  };
  assert.equal(await copyShop(user, { collection }, db), "ready");
  assert.equal(records.size, 0);
  records.set("userApiKeys/A", "newer");
  assert.equal(await copyShop(user, { collection }, db, true), "imported");
  assert.equal(records.get("userApiKeys/A"), "newer");
  const existing = records.get("users/A");
  assert.equal(existing.data.products.sku.price, 20);
  existing.plan = "paid";
  assert.equal(await copyShop(user, { collection }, db, true), "existing");
  assert.equal(records.get("users/A").plan, "paid");
});
