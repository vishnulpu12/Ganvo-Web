// Optional offline simulator. Keep its dependencies outside the Netlify project.
const { database } = require("targaryen");
const assert = require("node:assert/strict");
const rules = require("../database.rules.json");
const uid = "users/A";
const auth = { uid: "A", token: { email: "owner@example.test" } };
const initial = database(rules, {}).as(auth);
const info = {
  mail: auth.token.email,
  name: "Owner",
  shop: "A shop",
  ownerPhone: "9000000000",
  address: "Delhi",
  businessType: "Grocery",
  lowStockLimit: 8,
  createdAt: { ".sv": "timestamp" },
};
const product = { name: "Milk", price: 25.5, stock: 5, unitsSold: 0 };
const day = { date: "2026-05-22", units: 2, amount: 51 };
const customer = { name: "Raj", due: 42, phone: "" };
const ledger = { products: { p1: product }, salesDays: { [day.date]: day }, customers: { c1: customer } };
let count = 0;
function check(result, expected) {
  count += 1;
  assert.equal(result.allowed, expected, "Case " + count + "\n" + result.info);
  return result.newDatabase;
}

for (const plan of ["paid", "trial", false]) check(initial.update(uid, { info, plan }), false);
check(initial.update(uid, { plan: "free" }), false);
check(initial.write(uid + "/info", info), false);
check(initial.write(uid + "/data", ledger), false);
for (const invalid of [
  { mail: "other@example.test" },
  { name: "" },
  { shop: null },
  { createdAt: 123 },
  { role: "admin" },
])
  check(initial.update(uid, { info: { ...info, ...invalid }, plan: "free" }), false);

const profile = check(initial.update(uid, { info, plan: "free" }), true);
const owner = check(profile.write(uid + "/data", ledger), true);
const bill = {
  date: day.date, createdAt: 1779452450000, amount: 51, units: 2,
  customerName: "Raj", customerId: "c1", lines: { p1: { name: "Milk", price: 25.5, qty: 2 } },
};
check(owner.write(uid + "/data/bills/bill1", bill), true);
check(owner.as({ uid: "B" }).write(uid + "/data/bills/bill1", bill), false);
check(owner.write(uid + "/data/bills/bill1", { ...bill, amount: -1 }), false);
check(owner.write(uid + "/data/bills/bill1", { ...bill, lines: { p1: { name: "Milk", price: 25.5, qty: 0 } } }), false);
check(owner.read(uid), true);
check(owner.read(uid + "/data/customers/c1"), true);
for (const path of [
  "/",
  "users",
  "users/B",
  "users/B/info",
  "userApiKeys/A",
  "rateLimits/A",
  "aiAccounts/A",
  "aiAccounts/A/passes/order_A/remaining",
  "aiOrders/order_A",
  "checkoutLimits/A",
  "unknown",
]) {
  check(owner.read(path), false);
  check(owner.write(path, "bad"), false);
}
for (const other of [null, { uid: "B", token: auth.token }]) {
  const outsider = database(rules, owner.root).as(other);
  for (const path of [uid, uid + "/info/mail", uid + "/data/products", uid + "/data/customers/c1"]) {
    check(outsider.read(path), false);
    check(outsider.write(path, null), false);
  }
  check(outsider.write(uid + "/data/products/new", product), false);
  check(outsider.update(uid, { info, plan: "free" }), false);
}
check(owner.write(uid, null), false);
check(owner.write(uid, { info, plan: "paid" }), false);
check(owner.update(uid, { "info/shop": "Updated", plan: "paid" }), false);
check(owner.update(uid + "/info", { name: "New owner", city: "Mumbai", lowStockLimit: 12 }), true);
for (const change of [
  { ownerPhone: null },
  { ownerPhone: "9999999999" },
  { createdAt: 45 },
  { mail: "other@example.test" },
  { shop: null },
  { plan: "paid" },
  { lowStockLimit: 1.5 },
])
  check(owner.update(uid + "/info", change), false);
for (const plan of ["free", "paid", null]) check(owner.write(uid + "/plan", plan), false);
const assigned = database(rules, { users: { A: { plan: "paid" } } }).as(auth);
check(assigned.update(uid + "/info", info), true);
const paid = database(rules, { users: { A: { info: { ...info, createdAt: 1 }, plan: "paid" } } }).as(auth);
check(paid.update(uid + "/info", { shop: "Renamed" }), true);
check(paid.write(uid + "/plan", "free"), false);
check(paid.write(uid + "/data/products/p2", product), true);
check(owner.write(uid + "/data/products/p1/barcode", "00001234"), true);
check(owner.write(uid + "/data/products/p1/barcode", "bad/barcode"), false);
const phoneDb = initial.as({ uid: "A", token: { phone_number: "+919000000000" } });
check(phoneDb.update(uid, { info, plan: "free" }), false);
const phoneProfile = check(
  phoneDb.update(uid, { info: { ...info, ownerPhone: "+919000000000" }, plan: "free" }),
  true,
);
check(phoneProfile.write(uid + "/info/mail", "new@example.test"), false);

const path = uid + "/data";
for (const [key, value] of Object.entries({
  products: "bad",
  "products/malformed": { price: 2 },
  "products/p1/price": -1,
  "products/p1/stock": 0.5,
  "products/p1/unitsSold": -1,
  "products/p1/extra": "bad",
  "customers/c1/due": -42,
  "customers/c1/phone": 42,
  "salesDays/2026-05-22/date": "2026-05-23",
  "salesDays/2026-05-22/units": 1.5,
  "salesDays/x": { ...day, date: "x" },
  plan: "paid",
}))
  check(owner.write(path + "/" + key, value), false);
check(owner.write(path + "/customers/c1/due", 0), true);
check(owner.write(path + "/products/p1", null), true);
check(owner.write(path, { ...ledger, products: { p1: { ...product, stock: 3, unitsSold: 2 } } }), true);
check(owner.write(path, { ...ledger, products: { p1: { ...product, stock: -1 } } }), false);
const photo = uid + "/productPhotos/p1";
check(owner.write(photo, "milk-1.webp"), true);
check(owner.write(photo, "data:image/jpeg;base64,YQ=="), false);
check(owner.write(photo, "data:image/jpeg;base64,/9j/4AAQ"), true);
check(owner.write(uid + "/data/bills", "invalid"), false);
check(owner.write(uid + "/data/bills/bill1", { ...bill, lines: "invalid" }), false);
check(owner.write(photo, "data:image/svg+xml;base64,YQ=="), false);
check(owner.write(photo, "data:image/jpeg;base64," + "A".repeat(16384)), false);
check(owner.write(uid + "/productPhotos/missing", "milk-1.webp"), false);
check(owner.as({ uid: "B", token: auth.token }).read(photo), false);
check(owner.as({ uid: "B", token: auth.token }).write(photo, "milk-1.webp"), false);
check(owner.update(uid, { "data/products/new": product, "productPhotos/new": "milk-1.webp" }), true);
console.log(count + " local Realtime Database rule checks passed");
