import { startAssistant } from "./assistant.js";
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.13.0/firebase-app.js";
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  RecaptchaVerifier,
  signInWithPhoneNumber,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  signOut,
} from "https://www.gstatic.com/firebasejs/10.13.0/firebase-auth.js";
import {
  getFirestore,
  collection,
  doc,
  addDoc,
  setDoc,
  updateDoc,
  deleteDoc,
  onSnapshot,
  runTransaction,
  increment,
  enableIndexedDbPersistence,
} from "https://www.gstatic.com/firebasejs/10.13.0/firebase-firestore.js";

const firebaseConfig = {
  apiKey: "AIzaSyCEu6jIT9oJW-L8XSlVlyxv8ovF7v6-RR4",
  authDomain: "smartaishop-2ffc9.firebaseapp.com",
  databaseURL: "https://smartaishop-2ffc9-default-rtdb.asia-southeast1.firebasedatabase.app",
  projectId: "smartaishop-2ffc9",
  storageBucket: "smartaishop-2ffc9.firebasestorage.app",
  messagingSenderId: "328974456252",
  appId: "1:328974456252:web:ad15be7c21d34ee19487b9",
  measurementId: "G-W7SQ7RVKGM",
};
const fbApp = initializeApp(firebaseConfig);
const dbfs = getFirestore(fbApp);
enableIndexedDbPersistence(dbfs).catch((e) => {
  if (!["failed-precondition", "unimplemented"].includes(e.code)) console.warn("Offline storage unavailable.");
});
const auth = getAuth(fbApp);

const $ = (id) => document.getElementById(id);
const rs = (n) => "₹" + n.toLocaleString("en-IN");
const indiaDate = (offset = 0) =>
  new Date(Date.now() + 330 * 60000 + offset * 86400000).toISOString().slice(0, 10);
let currentUser = null,
  demo = false,
  products = [],
  salesDays = {},
  customers = [],
  profile = {};
let productsLoaded = false,
  salesLoaded = false,
  customersSubscribed = false;
let session = new AbortController();
let otp,
  captcha,
  signup = false;

window.__getProducts = () => products;
window.__getSalesDays = () => salesDays;
window.__isLoading = () => !(productsLoaded && salesLoaded);

function loadDemo() {
  products = [
    { id: "p1", name: "Aashirvaad Shudh Atta 5kg", category: "Grocery", price: 245, stock: 16, unitsSold: 64 },
    { id: "p2", name: "Amul Taaza Milk 500ml", category: "Dairy", price: 28, stock: 5, unitsSold: 142 },
    { id: "p3", name: "Parle-G Gold Biscuits", category: "Snacks", price: 20, stock: 34, unitsSold: 118 },
    { id: "p4", name: "Fortune Sunlite Oil 1L", category: "Grocery", price: 145, stock: 4, unitsSold: 89 },
    { id: "p5", name: "Tata Tea Premium 250g", category: "Beverages", price: 135, stock: 22, unitsSold: 76 },
    {
      id: "p6",
      name: "Colgate Strong Teeth 200g",
      category: "Personal Care",
      price: 110,
      stock: 28,
      unitsSold: 9,
    },
  ];

  const amounts = [6450, 7820, 6910, 9140, 8350, 11200, 14850];
  amounts.forEach((amount, i) => {
    const date = indiaDate(i - 6);
    salesDays[date] = { date, amount, units: Math.round(amount / 48) };
  });
  productsLoaded = salesLoaded = true;
  applyProfile({
    ownerName: "Rajesh Sharma",
    shopName: "Sharma Kirana & General Store",
    businessType: "Kirana / Grocery",
    ownerPhone: "9876543210",
    email: "demo@example.com",
  });
  $("storageBannerText").textContent =
    "Demo Counter Active — Sales, stock and customer entries stay in memory until you leave. Sahayak uses sample data.";
  $("storageBanner").classList.remove("hidden");
}
function userCollection(name) {
  if (!currentUser) throw new Error("Please login first.");
  return collection(dbfs, "users", currentUser.uid, name);
}
function userDoc(name, id) {
  if (!currentUser) throw new Error("Please login first.");
  return doc(dbfs, "users", currentUser.uid, name, id);
}

window.__fsAddProduct = async (p) => {
  if (!demo) return addDoc(userCollection("products"), p);
  products.push({ id: crypto.randomUUID(), ...p });
  refresh();
};
window.__fsDeleteProduct = async (id) => {
  if (!demo) return deleteDoc(userDoc("products", id));
  products = products.filter((p) => p.id !== id);
  refresh();
};
window.__fsRestock = async (p, qty) => {
  if (!demo) return updateDoc(userDoc("products", p.id), { stock: increment(qty) });
  p.stock += qty;
  refresh();
};
window.__fsRecordSale = (item, qty) => {
  const today = indiaDate();
  if (demo) {
    const row = (salesDays[today] ??= { date: today, amount: 0, units: 0 });
    item.stock -= qty;
    item.unitsSold += qty;
    row.units += qty;
    row.amount += qty * item.price;
    refresh();
    return;
  }
  const product = userDoc("products", item.id);
  const sales = userDoc("salesDays", today);
  return runTransaction(dbfs, async (tx) => {
    const current = (await tx.get(product)).data();
    if (!current || current.price !== item.price || !Number.isSafeInteger(qty) || qty < 1 || current.stock < qty) {
      throw new Error("Sale changed");
    }
    tx.update(product, { stock: current.stock - qty, unitsSold: (current.unitsSold || 0) + qty });
    tx.set(sales, { date: today, amount: increment(qty * current.price), units: increment(qty) }, { merge: true });
  });
};

function loadReports() {
  const days = Object.keys(salesDays)
    .sort()
    .slice(-7)
    .map((k) => salesDays[k]);
  const total = days.reduce((t, d) => t + Number(d.amount || 0), 0);
  const best = Math.max(0, ...days.map((d) => Number(d.amount || 0)));
  $("rStats").innerHTML = [
    ["Last 7 recorded days", total],
    ["Daily average", Math.round(total / (days.length || 1))],
    ["Best day", best],
  ]
    .map(
      ([l, v]) =>
        `<div class="bg-surface border border-rule rounded-xl p-5"><p class="text-sm text-ink-secondary">${l}</p><p class="font-display font-bold text-2xl">${rs(v)}</p></div>`,
    )
    .join("");
  const low = products
    .filter((p) => Number(p.stock) < (window.__gvLimit || 8))
    .map((p) => `Restock ${p.name}: only ${p.stock} left.`);
  const top = [...products].sort((a, b) => (b.unitsSold || 0) - (a.unitsSold || 0))[0];
  if (top?.unitsSold) low.push(`${top.name} sells the most. Keep it well stocked.`);
  $("rTips").innerHTML = (low.length ? low : ["Add products and sales to see suggestions."])
    .map((t) => `<li>${escapeHtml(t)}</li>`)
    .join("");
}

function updateSummary() {
  $("pCount").textContent = products.length;
  $("pSales").textContent = rs(totalRevenue());
  $("pLow").textContent = lowStock().length;
}

function refresh() {
  renderAll();
  loadReports();
  updateSummary();
}

function applyProfile(data) {
  profile = data;
  const limit = data.lowStockLimit;
  window.__gvLimit = Number.isInteger(limit) && limit >= 1 && limit <= 999 ? limit : 8;
  const owner = String(data.ownerName || currentUser?.displayName || currentUser?.email?.split("@")[0] || "Owner");
  const shop = String(data.shopName || owner + "'s Dukan");
  const initials = owner
    .trim()
    .split(/\s+/)
    .map((w) => w[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();
  $("profileName").textContent = owner;
  $("headerShopBadge").textContent = owner.toUpperCase();
  $("profileAvatar").textContent = $("pAvatar").textContent = initials;
  $("welcomeOwnerName").textContent = $("pShop").textContent = shop;
  $("pType").textContent = data.businessType || "";
  $("pCity").textContent = data.city || "";
  $("sType").innerHTML = $("businessType").innerHTML;
  // Keep existing accounts' category labels even if they predate the new categories.
  if (data.businessType) {
    if (!Array.from($("sType").options).some((o) => o.value === data.businessType)) {
      $("sType").add(new Option(data.businessType, data.businessType));
    }
    $("sType").value = data.businessType;
  }
  $("sOwner").value = owner;
  $("sShop").value = shop;
  $("sCity").value = data.city || "";
  $("sAddress").value = data.address || "";
  $("sLimit").value = window.__gvLimit;
  $("sPhone").value = currentUser?.phoneNumber || data.ownerPhone || data.phone || "";
  $("sPhone").readOnly = !!$("sPhone").value;
  $("phoneLabel").textContent = $("sPhone").readOnly ? "Mobile number (locked)" : "Mobile number";
  $("sEmail").value = currentUser?.email || data.email || "";
  $("profileEmail").textContent = $("sEmail").value;
  refresh();
}

$("setForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  const { signal } = session;
  const data = {
    ownerName: $("sOwner").value.trim(),
    shopName: $("sShop").value.trim(),
    businessType: $("sType").value,
    address: $("sAddress").value.trim(),
    city: $("sCity").value.trim(),
    lowStockLimit: $("sLimit").valueAsNumber,
  };
  if (!data.ownerName || !data.shopName) {
    $("sMsg").textContent = "Enter the owner and shop names.";
    return;
  }
  if (!$("sPhone").readOnly && $("sPhone").value.trim()) data.ownerPhone = $("sPhone").value.trim();
  try {
    if (demo) applyProfile({ ...profile, ...data });
    else await setDoc(userDoc("meta", "profile"), data, { merge: true });
    if (!signal.aborted) $("sMsg").textContent = "Profile saved.";
  } catch {
    if (!signal.aborted) $("sMsg").textContent = "Could not save your profile. Please try again.";
  }
});
$("shareCard").addEventListener("click", async () => {
  const { signal } = session;
  const text = [profile.shopName, profile.businessType, profile.address, profile.city, $("sPhone").value]
    .filter(Boolean)
    .join("\n");
  try {
    if (navigator.share) await navigator.share({ title: profile.shopName, text });
    else {
      await navigator.clipboard.writeText(text);
      if (!signal.aborted) $("sMsg").textContent = "Dukan card copied.";
    }
  } catch (e) {
    if (!signal.aborted && e.name !== "AbortError") $("sMsg").textContent = "Could not share the card.";
  }
});

function showCustomers() {
  $("cTotal").textContent = rs(customers.reduce((t, c) => t + c.due, 0));
  $("cList").innerHTML =
    customers
      .map(
        (c) =>
          '<div class="flex justify-between items-center gap-3 border-b border-rule py-3">' +
          '<span class="min-w-0 break-words">' +
          escapeHtml(c.name) +
          ' <span class="text-ink-secondary">' +
          escapeHtml(c.phone || "") +
          "</span></span>" +
          '<span class="shrink-0 font-semibold">' +
          rs(c.due) +
          (c.due > 0
            ? '<button type="button" data-paid="' +
              escapeHtml(c.id) +
              '" class="ml-2 text-terracotta">Mark paid</button>'
            : '<span class="ml-2 text-emerald-ink">Paid</span>') +
          "</span></div>",
      )
      .join("") || "No customers yet. Add your first udhar entry above.";
}
$("custForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  const { signal } = session;
  const c = { name: $("cName").value.trim(), phone: $("cPhone").value.trim(), due: $("cDue").valueAsNumber };
  if (!c.name) return showToast("Enter a customer name.", "error");
  const submit = event.submitter;
  if (submit) submit.disabled = true;
  try {
    if (demo) {
      customers.push({ ...c, id: crypto.randomUUID() });
      showCustomers();
    } else await addDoc(userCollection("customers"), c);
    if (!signal.aborted) event.target.reset();
  } catch {
    if (!signal.aborted) showToast("Could not save the customer. Please try again.", "error");
  } finally {
    if (submit && !signal.aborted) submit.disabled = false;
  }
});
$("cList").addEventListener("click", async (event) => {
  const id = event.target.dataset.paid;
  if (!id || !confirm("Mark this udhar as fully paid?")) return;
  const { signal } = session;
  try {
    if (demo) {
      customers.find((c) => c.id === id).due = 0;
      showCustomers();
    } else await updateDoc(userDoc("customers", id), { due: 0 });
  } catch {
    if (!signal.aborted) showToast("Could not mark this balance as paid.", "error");
  }
});

function listen(ref, handle, failed) {
  const { signal } = session;
  const stop = onSnapshot(
    ref,
    (snap) => {
      if (!signal.aborted) handle(snap);
    },
    () => {
      if (signal.aborted) return;
      if (failed) return failed();
      $("storageBannerText").textContent = "Could not sync your ledger. Check your connection and reload.";
      $("storageBanner").classList.remove("hidden");
    },
  );
  signal.addEventListener("abort", stop, { once: true });
}

window.onNavigate = (page) => {
  if (page === "assistant") window.checkKey();
  if (page === "customers" && currentUser && !customersSubscribed) {
    customersSubscribed = true;
    $("cList").textContent = "Loading customer balances…";
    listen(
      userCollection("customers"),
      (snap) => {
        customers = snap.docs
          .map((d) => ({ ...d.data(), id: d.id }))
          .filter((c) => typeof c.name === "string" && Number.isFinite(c.due) && c.due >= 0);
        showCustomers();
      },
      () => {
        customersSubscribed = false;
        $("cList").textContent = "Unable to load customers. Please check access to this shop’s ledger.";
      },
    );
  }
};

function listenToShop(user) {
  listen(userDoc("meta", "profile"), (snap) => {
    const data = snap.data();
    if (data?.shopName) {
      applyProfile(data);
      $("gvOnboard").classList.add("hidden");
    } else {
      $("obType").innerHTML = $("businessType").innerHTML;
      $("obEmail").value = user.email || "";
      $("obEmail").readOnly = !!user.email;
      $("obMobile").value = user.phoneNumber || "";
      $("obMobile").readOnly = !!user.phoneNumber;
      $("obOwner").value = user.displayName || "";
      $("gvOnboard").classList.remove("hidden");
    }
  });
  listen(userCollection("products"), (snap) => {
    products = snap.docs
      .map((d) => ({ ...d.data(), id: d.id }))
      .filter(
        (p) =>
          typeof p.name === "string" &&
          Number.isFinite(p.price) &&
          Number.isSafeInteger(p.stock) &&
          Number.isSafeInteger(p.unitsSold ?? 0),
      );
    productsLoaded = true;
    refresh();
  });
  listen(userCollection("salesDays"), (snap) => {
    salesDays = {};
    snap.forEach((d) => {
      const v = d.data();
      if (/^\d{4}-\d{2}-\d{2}$/.test(d.id) && Number.isFinite(v.amount) && Number.isSafeInteger(v.units))
        salesDays[d.id] = { date: d.id, amount: v.amount, units: v.units };
    });
    salesLoaded = true;
    refresh();
  });
}

$("obForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  const { signal } = session;
  const value = (id) => $(id).value.trim();
  const data = {
    email: value("obEmail"),
    ownerPhone: value("obMobile"),
    ownerName: value("obOwner"),
    shopName: value("obShop"),
    businessType: value("obType"),
    address: value("obAddress"),
    createdAt: new Date().toISOString(),
  };
  if (!data.shopName || !data.ownerName || !data.address) {
    $("obMsg").textContent = "Please enter your name, shop and address.";
    return;
  }
  $("obForm").classList.add("hidden");
  $("obSetup").classList.remove("hidden");
  $("obBar").style.width = "50%";
  $("obStep").textContent = "Saving your shop details";
  try {
    await setDoc(userDoc("meta", "profile"), data, { merge: true });
    if (signal.aborted) return;
    $("obBar").style.width = "100%";
    $("gvOnboard").classList.add("hidden");
  } catch {
    if (signal.aborted) return;
    $("obSetup").classList.add("hidden");
    $("obForm").classList.remove("hidden");
    $("gvOnboard").classList.remove("hidden");
    $("obMsg").textContent = "Could not save your details. Check your connection and try again.";
  }
});

function authError(err) {
  const reasons = {
    "auth/invalid-credential": "Incorrect email or password.",
    "auth/invalid-email": "Please enter a valid email.",
    "auth/email-already-in-use": "An account with this email already exists.",
    "auth/weak-password": "Password must be at least 6 characters.",
    "auth/popup-closed-by-user": "Google sign-in was closed. Try again.",
    "auth/popup-blocked": "Allow pop-ups to sign in with Google.",
    "auth/invalid-phone-number": "Check the mobile number.",
    "auth/invalid-verification-code": "That OTP is not correct.",
    "auth/too-many-requests": "Too many attempts. Please try again later.",
    "auth/operation-not-allowed": "This sign-in method is not enabled yet. Try email.",
    "auth/unauthorized-domain": "This website is not authorized for sign-in yet.",
  };
  $("gvAuthMsg").textContent = reasons[err.code] || "Sign-in failed. Please try again.";
}
function showEmail(on) {
  $("authForm").classList.toggle("hidden", !on);
  $("emailToggle").setAttribute("aria-expanded", String(on));
  $("emailToggle").textContent = on ? "Hide email form" : signup ? "Sign up with email" : "Log in with email";
  if (on) $("authEmail").focus();
}
$("emailToggle").onclick = () => showEmail($("authForm").classList.contains("hidden"));
window.setAuthMode = (mode) => {
  signup = mode === "signup";
  for (const [name, active] of [
    ["loginTab", !signup],
    ["signupTab", signup],
  ]) {
    $(name).className =
      "py-1.5 text-xs rounded-md transition-all " +
      (active
        ? "font-semibold bg-surface text-ink border border-rule shadow-hairline"
        : "font-medium text-ink-secondary hover:text-ink");
    $(name).setAttribute("aria-pressed", String(active));
  }
  $("authTitle").textContent = signup ? "Create your dukan" : "Log in to your dukan";
  $("authSubtitle").textContent = signup
    ? "Sign up with Google, your phone number or email."
    : "Use your phone number, Google or email.";
  $("gvGoogleText").textContent = signup ? "Sign up with Google" : "Login with Google";
  $("authSubmit").textContent = signup ? "Create account" : "Log in";
  $("authPassword").autocomplete = signup ? "new-password" : "current-password";
  $("gvAuthMsg").textContent = "";
  showEmail(!$("authForm").classList.contains("hidden"));
};
$("authForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  $("authSubmit").disabled = true;
  $("gvAuthMsg").textContent = "";
  try {
    const submit = signup ? createUserWithEmailAndPassword : signInWithEmailAndPassword;
    await submit(auth, $("authEmail").value.trim(), $("authPassword").value);
  } catch (err) {
    authError(err);
  } finally {
    $("authSubmit").disabled = false;
  }
});
$("gvGoogle").onclick = () => {
  $("gvAuthMsg").textContent = "";
  signInWithPopup(auth, new GoogleAuthProvider()).catch(authError);
};
function resetOtp() {
  otp = null;
  $("gvOtpForm").reset();
  $("gvOtpForm").classList.add("hidden");
  $("gvSend").classList.remove("hidden");
}
$("gvNum").addEventListener("input", resetOtp);
$("gvPhoneForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  if (otp || $("gvSend").disabled) return;
  const { signal } = session;
  const number = $("gvNum").value;
  $("gvAuthMsg").textContent = "";
  $("gvSend").disabled = true;
  try {
    captcha ||= new RecaptchaVerifier(auth, "gvCaptcha", { size: "invisible" });
    const result = await signInWithPhoneNumber(auth, "+91" + number, captcha);
    if (signal.aborted || $("gvNum").value !== number) return;
    otp = result;
    $("gvOtpForm").classList.remove("hidden");
    $("gvSend").classList.add("hidden");
    $("gvOtp").focus();
  } catch (err) {
    if (!signal.aborted) {
      captcha?.clear();
      captcha = null;
      authError(err);
    }
  } finally {
    $("gvSend").disabled = false;
  }
});
$("gvOtpForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!otp) return;
  $("gvAuthMsg").textContent = "";
  try {
    await otp.confirm($("gvOtp").value);
  } catch (err) {
    authError(err);
  }
});

function openSession(user, preview = false) {
  session.abort();
  session = new AbortController();
  window.shopSignal = session.signal;
  currentUser = user;
  demo = preview;
  products = [];
  salesDays = {};
  customers = [];
  profile = {};
  productsLoaded = salesLoaded = customersSubscribed = false;
  window.__gvLimit = 8;
  captcha?.clear();
  captcha = null;
  resetOtp();
  for (const id of ["authForm", "gvPhoneForm", "custForm", "setForm", "obForm"]) $(id).reset();
  for (const id of ["sMsg", "obMsg", "profileName", "profileEmail", "pShop", "pAvatar", "pType", "pCity"])
    $(id).textContent = "";
  $("custForm").querySelector("button").disabled = false;
  $("authScreen").classList.toggle("hidden", !!user || demo);
  $("appRoot").classList.toggle("hidden", !user && !demo);
  $("appRoot").classList.toggle("flex", !!user || demo);
  $("demoPill").classList.toggle("hidden", !demo);
  $("gvOnboard").classList.add("hidden");
  $("obSetup").classList.add("hidden");
  $("obForm").classList.remove("hidden");
  $("storageBanner").classList.add("hidden");
  $("helpBox").classList.add("hidden");
  showEmail(false);
  setAuthMode("login");
  startAssistant(user, demo, session.signal);
  resetLedger();
  showCustomers();
  if (demo) loadDemo();
  else if (user) {
    applyProfile({});
    listenToShop(user);
  } else refresh();
}

window.enterDemoMode = () => {
  if (!currentUser) openSession(null, true);
};
window.logoutUser = async () => {
  if (demo) return openSession(null);
  try {
    await signOut(auth);
  } catch {
    showToast("Could not sign out. Please try again.", "error");
  }
};
onAuthStateChanged(auth, (user) => {
  if (user || !demo) openSession(user);
});
