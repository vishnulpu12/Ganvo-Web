import { startAssistant } from "./assistant.js";
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.13.0/firebase-app.js";
import {
  getAuth,
  GoogleAuthProvider,
  signInWithCredential,
  signInWithPopup,
  RecaptchaVerifier,
  signInWithPhoneNumber,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  signOut,
} from "https://www.gstatic.com/firebasejs/10.13.0/firebase-auth.js";
import {
  getDatabase,
  ref,
  push,
  update,
  set,
  remove,
  onValue,
  runTransaction,
  increment,
  serverTimestamp,
} from "https://www.gstatic.com/firebasejs/10.13.0/firebase-database.js";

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
const db = getDatabase(fbApp);
const auth = getAuth(fbApp);

const $ = (id) => document.getElementById(id);
const rs = (n) => "₹" + n.toLocaleString("en-IN");
const indiaDate = (offset = 0) =>
  new Date(Date.now() + 330 * 60000 + offset * 86400000).toISOString().slice(0, 10);
let currentUser = null,
  plan = null,
  products = [],
  salesDays = {},
  bills = [],
  customers = [],
  profile = {};
let loaded = false;
let session = new AbortController();
let otp,
  captcha,
  signup = false;

window.__getProducts = () => products;
window.__getCustomers = () => customers;
window.__getBills = () => bills;
window.shopDate = indiaDate;
window.totalDue = () => customers.reduce((total, c) => total + c.due, 0);
window.__getSalesDays = () => salesDays;
window.__isLoading = () => !loaded;

function userRef(path = "") {
  if (!currentUser || currentUser.uid !== auth.currentUser?.uid) throw new Error("Please login first.");
  return ref(db, `users/${currentUser.uid}${path ? "/" + path : ""}`);
}

window.productNameKey = (name) => name.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();

window.__shopSaveProduct = async (product, photo, existingId) => {
  const catalog = userRef("data/products");
  const id = existingId || push(catalog).key;
  const photoRef = photo !== undefined && photo !== null ? userRef("productPhotos/" + id) : null;
  const nameKey = window.productNameKey(product.name);
  let reason = "";
  const result = await runTransaction(
    catalog,
    (current) => {
      reason = "";
      // On a cold cache a null proposal allows Firebase to retry with the server data.
      if (current === null && existingId) return null;
      const entries = current ?? {};
      if (existingId && !entries[id]) {
        reason = "This product was removed. Refresh the stock list.";
        return;
      }
      if (
        Object.entries(entries).some(([key, item]) => key !== id && window.productNameKey(item.name) === nameKey)
      ) {
        reason = "A product with that name already exists. Use a different name.";
        return;
      }
      if (product.barcode && Object.entries(entries).some(([key, item]) => key !== id && item.barcode === product.barcode)) {
        reason = "This barcode is linked to another product.";
        return;
      }
      const updated = { ...entries[id], ...product };
      if (!updated.barcode) delete updated.barcode;
      return { ...entries, [id]: updated };
    },
    { applyLocally: false },
  );
  if (reason) return { error: reason };
  if (!result.committed || !result.snapshot.child(id).exists()) {
    return { error: "Could not save this product. Try again." };
  }
  if (photoRef) {
    try {
      await set(photoRef, photo || null);
    } catch {
      return { warning: "Product saved without its photo. Check that the current Firebase rules are published." };
    }
  }
  return {};
};
window.__shopDeleteProduct = (id) => {
  if (!products.find((p) => p.id === id)?.photo) return remove(userRef("data/products/" + id));
  return update(userRef(), {
    ["data/products/" + id]: null,
    ["productPhotos/" + id]: null,
  });
};
window.__shopRestock = (p, qty) => update(userRef("data/products/" + p.id), { stock: increment(qty) });
window.__shopRecordSale = async (items, customerId) => {
  const today = indiaDate();
  const ledger = userRef("data");
  const billId = push(userRef("data/bills")).key;
  const createdAt = Date.now();
  const productIds = new Set(items.map((item) => item.id));
  if (!items.length || productIds.size !== items.length) throw new Error("Invalid bill");

  let reason = "";
  const result = await runTransaction(
    ledger,
    (data) => {
      if (data === null) return null;
      reason = "";
      const customer = customerId ? data.customers?.[customerId] : null;
      if (customerId && !customer) {
        reason = "This customer is unavailable. Choose another customer.";
        return;
      }

      const lines = {};
      let units = 0;
      let amountInPaise = 0;
      for (const { id, price, qty } of items) {
        const product = data.products?.[id];
        if (!product || product.price !== price || !Number.isSafeInteger(qty) || qty < 1 || product.stock < qty) {
          reason = "Stock or price changed. Review the items and try again.";
          return;
        }
        lines[id] = { name: product.name, price, qty };
        units += qty;
        amountInPaise += qty * Math.round(price * 100);
      }
      if (!Number.isSafeInteger(amountInPaise)) {
        reason = "This bill total is too large. Reduce the quantities.";
        return;
      }

      for (const { id, qty } of items) {
        data.products[id].stock -= qty;
        data.products[id].unitsSold += qty;
      }
      const amount = amountInPaise / 100;
      data.salesDays ??= {};
      const day = (data.salesDays[today] ??= { date: today, amount: 0, units: 0 });
      day.amount += amount;
      day.units += units;
      data.bills ??= {};
      data.bills[billId] = {
        date: today, createdAt, amount, units, lines,
        customerName: customer?.name ?? "Walk-in customer",
        ...(customerId ? { customerId } : {}),
      };
      return data;
    },
    { applyLocally: false },
  );
  if (!result.committed || !result.snapshot.child("bills/" + billId).exists()) {
    throw new Error(reason || "The bill could not be saved.");
  }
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
  const owner = String(data.name || currentUser?.displayName || currentUser?.email?.split("@")[0] || "Owner");
  const shop = String(data.shop || owner + "'s Dukan");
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
  if ($("sPincode")) $("sPincode").value = data.pincode || "";
  if ($("sGstin")) $("sGstin").value = data.gstin || "";
  if ($("sUpiId")) $("sUpiId").value = data.upiId || "";
  if ($("sReturnNote")) $("sReturnNote").value = data.returnNote || "";
  $("sLimit").value = window.__gvLimit;
  $("sPhone").value = currentUser?.phoneNumber || data.ownerPhone || "";
  $("sPhone").readOnly = !!$("sPhone").value;
  $("phoneLabel").textContent = $("sPhone").readOnly ? "Mobile number (locked)" : "Mobile number";
  $("sEmail").value = currentUser?.email || data.mail || "";
  $("profileEmail").textContent = $("sEmail").value;
  refresh();
}

$("setForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  const { signal } = session;
  const data = {
    name: $("sOwner").value.trim(),
    shop: $("sShop").value.trim(),
    businessType: $("sType").value,
    address: $("sAddress").value.trim(),
    city: $("sCity").value.trim(),
    pincode: ($("sPincode")?.value || "").trim(),
    gstin: ($("sGstin")?.value || "").trim().toUpperCase(),
    upiId: ($("sUpiId")?.value || "").trim(),
    returnNote: ($("sReturnNote")?.value || "").trim(),
    lowStockLimit: $("sLimit").valueAsNumber,
  };
  if (!data.name || !data.shop) {
    $("sMsg").textContent = "Enter the owner and shop names.";
    return;
  }
  if (!$("sPhone").readOnly && $("sPhone").value.trim()) data.ownerPhone = $("sPhone").value.trim();
  try {
    await update(userRef("info"), data);
    if (!signal.aborted) $("sMsg").textContent = "Profile saved.";
  } catch {
    if (!signal.aborted) $("sMsg").textContent = "Could not save your profile. Please try again.";
  }
});
$("shareCard").addEventListener("click", async () => {
  const { signal } = session;
  const text = [
    profile.shop,
    profile.businessType,
    [profile.address, profile.city, profile.pincode].filter(Boolean).join(", "),
    profile.gstin ? `GSTIN: ${profile.gstin}` : "",
    profile.upiId ? `UPI: ${profile.upiId}` : "",
    $("sPhone").value,
  ]
    .filter(Boolean)
    .join("\n");
  try {
    if (navigator.share) await navigator.share({ title: profile.shop, text });
    else {
      await navigator.clipboard.writeText(text);
      if (!signal.aborted) $("sMsg").textContent = "Dukan card copied.";
    }
  } catch (e) {
    if (!signal.aborted && e.name !== "AbortError") $("sMsg").textContent = "Could not share the card.";
  }
});

function showCustomers() {
  $("cTotal").textContent = rs(window.totalDue());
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
      .join("") || "No customers yet. Add a customer above to use them in Billing.";
}
$("custForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  const { signal } = session;
  const c = { name: $("cName").value.trim(), phone: $("cPhone").value.trim(), due: $("cDue").valueAsNumber };
  if (!c.name) return showToast("Enter a customer name.", "error");
  const submit = event.submitter;
  if (submit) submit.disabled = true;
  try {
    await push(userRef("data/customers"), c);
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
    await update(userRef("data/customers/" + id), { due: 0 });
  } catch {
    if (!signal.aborted) showToast("Could not mark this balance as paid.", "error");
  }
});

window.onNavigate = (page) => {
  if (page === "assistant" || page === "settings") window.checkPlan();
};

function rows(snapshot) {
  const items = [];
  snapshot.forEach((entry) => {
    items.push({ ...entry.val(), id: entry.key });
  });
  return items;
}

function listenToShop(user) {
  const { signal } = session;
  const stop = onValue(
    userRef(),
    (snapshot) => {
      if (signal.aborted) return;
      const previousPlan = plan;
      plan = snapshot.child("plan").val();
      const info = snapshot.child("info").val();
      if (!info) {
        $("obType").innerHTML = $("businessType").innerHTML;
        $("obEmail").value = user.email || "";
        $("obEmail").readOnly = !!user.email;
        $("obMobile").value = user.phoneNumber || "";
        $("obMobile").readOnly = !!user.phoneNumber;
        $("obOwner").value = user.displayName || "";
        $("gvOnboard").classList.remove("hidden");
        return;
      }
      if ($("obSetup").classList.contains("hidden")) $("gvOnboard").classList.add("hidden");
      if (!loaded || plan !== previousPlan) {
        $("pPlan").textContent = plan === "paid" ? "Paid" : "Free";
        if (loaded) window.checkPlan();
      }
      products = rows(snapshot.child("data/products")).filter(
        (p) =>
          typeof p.name === "string" &&
          Number.isFinite(p.price) &&
          Number.isSafeInteger(p.stock) &&
          Number.isSafeInteger(p.unitsSold),
      );
      const photos = snapshot.child("productPhotos");
      products.forEach((product) => {
        product.photo = photos.child(product.id).val();
      });
      customers = rows(snapshot.child("data/customers")).filter(
        (c) => typeof c.name === "string" && Number.isFinite(c.due) && c.due >= 0,
      );
      salesDays = {};
      snapshot.child("data/salesDays").forEach((day) => {
        const v = day.val();
        if (/^\d{4}-\d{2}-\d{2}$/.test(day.key) && Number.isFinite(v.amount) && Number.isSafeInteger(v.units))
          salesDays[day.key] = { date: day.key, amount: v.amount, units: v.units };
      });
      bills = rows(snapshot.child("data/bills")).filter((bill) => bill.lines && typeof bill.date === "string");
      loaded = true;
      showCustomers();
      // Stock changes must not replace unsaved profile form edits.
      if (JSON.stringify(info) !== JSON.stringify(profile)) applyProfile(info);
      else refresh();
    },
    () => {
      if (signal.aborted) return;
      $("storageBannerText").textContent = "Could not sync your shop. Check Firebase access and reload.";
      $("storageBanner").classList.remove("hidden");
    },
  );
  signal.addEventListener("abort", stop, { once: true });
}

$("obForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  const { signal } = session;
  const value = (id) => $(id).value.trim();
  const data = {
    mail: currentUser.email || value("obEmail"),
    ownerPhone: currentUser.phoneNumber || value("obMobile"),
    name: value("obOwner"),
    shop: value("obShop"),
    businessType: value("obType"),
    address: value("obAddress"),
    city: value("obCity"),
    lowStockLimit: 8,
    createdAt: serverTimestamp(),
  };
  if (!data.shop || !data.name || !data.address) {
    $("obMsg").textContent = "Please enter your name, shop and address.";
    return;
  }
  $("obForm").classList.add("hidden");
  $("obSetup").classList.remove("hidden");
  $("obBar").style.width = "50%";
  $("obStep").textContent = "Saving your shop details";
  try {
    // An administrator may have assigned a plan before the first sign-in.
    if (plan === null) await update(userRef(), { info: data, plan: "free" });
    else await update(userRef("info"), data);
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

function authError(err, phone = false) {
  const reasons = {
    "auth/invalid-credential": "Incorrect email or password.",
    "auth/invalid-email": "Please enter a valid email.",
    "auth/email-already-in-use": "An account with this email already exists.",
    "auth/weak-password": "Password must be at least 6 characters.",
    "auth/popup-closed-by-user": "Google sign-in was closed. Try again.",
    "auth/popup-blocked": "Allow pop-ups to sign in with Google.",
    "auth/session-expired": "Your OTP expired. Request a new one.",
    "auth/invalid-verification-id": "Verification expired. Request another OTP.",
    "auth/invalid-api-key": "Phone verification is misconfigured. Use Google or email and contact support.",
    "auth/billing-not-enabled": "SMS billing is unavailable. Use Google or email and contact support.",
    "auth/quota-exceeded": "The SMS quota is exhausted. Use email or Google for now.",
    "auth/captcha-check-failed": "Phone verification failed. Allow reCAPTCHA and try again.",
    "auth/invalid-app-credential": "Phone verification failed. Check the site domain and reCAPTCHA settings.",
    "auth/missing-app-credential": "Allow reCAPTCHA in your browser and retry.",
    "auth/app-not-authorized": "This website is not authorized for Firebase phone login.",
    "auth/network-request-failed": "Check your connection and allow Google verification scripts.",
    "auth/code-expired": "Your OTP expired. Request a new one.",
    "auth/invalid-phone-number": "Check the mobile number.",
    "auth/invalid-verification-code": "That OTP is not correct.",
    "auth/too-many-requests": "Too many attempts. Please try again later.",
    "auth/operation-not-allowed": "This sign-in method is not enabled yet. Try email.",
    "auth/unauthorized-domain": "This website is not authorized for sign-in yet.",
  };
  let message = reasons[err.code] || "Sign-in failed. Please try again.";
  if (phone && err.code === "auth/internal-error")
    message = "Phone verification could not load. Allow Google reCAPTCHA and retry, or use email.";
  if (phone && err.code === "auth/invalid-credential") message = "Phone verification failed. Request a new OTP.";
  if (phone && err.code === "auth/operation-not-allowed")
    message = "SMS sign-in is unavailable. Check the Firebase Phone provider and India SMS region.";
  if (phone && /BILLING_NOT_ENABLED/.test(err.message)) message = reasons["auth/billing-not-enabled"];
  if (phone && /SMS_REGION|SMS_NOT_ALLOWED/.test(err.message))
    message = "SMS delivery is disabled for India. Contact support.";
  const code = phone && /^auth\/[a-z-]+$/.test(err.code) ? " (" + err.code + ")" : "";
  $("gvAuthMsg").textContent = message + code;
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
  $("authTitle").textContent = signup ? "Sign up" : "Log in to your dukan";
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
$("gvGoogle").onclick = async () => {
  $("gvAuthMsg").textContent = "";
  const { signal } = session;
  $("gvGoogle").disabled = true;
  try {
    if (window.androidRequest) {
      const token = await window.androidRequest("google");
      if (!signal.aborted) await signInWithCredential(auth, GoogleAuthProvider.credential(token));
    } else {
      await signInWithPopup(auth, new GoogleAuthProvider());
    }
  } catch (error) {
    if (signal.aborted || error.message === "cancelled") return;
    if (error.message === "no-account")
      $("gvAuthMsg").textContent = "Add a Google account in Android Settings and try again, or use email.";
    else if (window.androidRequest && !error.code)
      $("gvAuthMsg").textContent = "Google sign-in could not start. Check Google Play services or use email.";
    else authError(error);
  } finally {
    $("gvGoogle").disabled = false;
  }
};
let resendTimer;
const verifyButton = $("gvOtpForm").querySelector("button");
function otpStep(active) {
  for (const id of ["authTabs", "gvPhoneForm", "authSubtitle", "emailToggle"])
    $(id).classList.toggle("hidden", active);
  $("changeNumber").classList.toggle("hidden", !active);
  $("gvOtpForm").classList.toggle("hidden", !active);
  $("authTitle").textContent = active ? "Verify your number" : signup ? "Sign up" : "Log in to your dukan";
  $("gvGoogleText").textContent = active
    ? "Continue with Google"
    : signup
      ? "Sign up with Google"
      : "Login with Google";
  if (active) showEmail(false);
}
$("changeNumber").onclick = () => {
  if (verifyButton.disabled) return;
  resetOtp();
  $("gvNum").focus();
  $("gvNum").select();
};
function resetOtp() {
  clearInterval(resendTimer);
  otp = null;
  $("gvOtpForm").reset();
  otpStep(false);
  $("gvSend").classList.remove("hidden");
  $("gvPhoneStatus").textContent = "";
  $("gvAuthMsg").textContent = "";
}
function clearCaptcha() {
  captcha?.clear();
  captcha = null;
  $("gvCaptcha").replaceChildren();
}
function countdown() {
  clearInterval(resendTimer);
  const until = Date.now() + 30000;
  const tick = () => {
    const seconds = Math.ceil((until - Date.now()) / 1000);
    $("gvResend").disabled = seconds > 0;
    $("gvResend").textContent = seconds > 0 ? "Resend OTP in " + seconds + "s" : "Didn’t receive it? Resend OTP";
    if (seconds <= 0) clearInterval(resendTimer);
  };
  tick();
  resendTimer = setInterval(tick, 1000);
}
$("gvNum").addEventListener("input", resetOtp);
$("gvResend").onclick = () => sendOtp(true);
$("gvPhoneForm").addEventListener("submit", (event) => {
  event.preventDefault();
  if (!otp) sendOtp(false);
});
async function sendOtp(resending) {
  if ($("gvSend").disabled || verifyButton.disabled) return;
  const { signal } = session;
  const digits = $("gvNum").value.replace(/[\s()-]/g, "");
  const match = /^(?:[+]?91|0)?([0-9]{10})$/.exec(digits);
  if (!match) {
    $("gvAuthMsg").textContent = "Enter a 10-digit Indian mobile number.";
    return;
  }
  const number = match[1];
  $("gvNum").value = number;
  $("gvNum").readOnly = true;
  $("gvSend").disabled = $("gvResend").disabled = verifyButton.disabled = true;
  $("gvAuthMsg").textContent = "";
  $("gvPhoneStatus").textContent = "Verifying your browser and sending OTP…";
  try {
    clearCaptcha();
    captcha = new RecaptchaVerifier(auth, "gvCaptcha", { size: "invisible" });
    const result = await signInWithPhoneNumber(auth, "+91" + number, captcha);
    if (signal.aborted) return;
    otp = result;
    $("gvOtpForm").reset();
    otpStep(true);
    $("gvSend").classList.add("hidden");
    $("gvPhoneStatus").textContent =
      "Check your SMS for the code requested for +91 ••••••" + number.slice(-4) + ".";
    countdown();
    $("gvOtp").focus();
  } catch (err) {
    if (!signal.aborted) {
      clearCaptcha();
      $("gvPhoneStatus").textContent = "";
      if (resending) $("gvResend").disabled = false;
      authError(err, true);
    }
  } finally {
    if (!signal.aborted) $("gvNum").readOnly = $("gvSend").disabled = verifyButton.disabled = false;
  }
}
$("gvOtpForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!otp || verifyButton.disabled) return;
  const { signal } = session;
  $("gvAuthMsg").textContent = "";
  $("gvNum").readOnly = verifyButton.disabled = true;
  try {
    await otp.confirm($("gvOtp").value);
  } catch (err) {
    if (signal.aborted) return;
    if (["auth/code-expired", "auth/session-expired", "auth/invalid-verification-id"].includes(err.code))
      resetOtp();
    authError(err, true);
  } finally {
    if (!signal.aborted) $("gvNum").readOnly = verifyButton.disabled = false;
  }
});

function openSession(user) {
  session.abort();
  session = new AbortController();
  window.shopSignal = session.signal;
  currentUser = user;
  plan = null;
  products = [];
  salesDays = {};
  bills = [];
  customers = [];
  profile = {};
  loaded = false;
  window.__gvLimit = 8;
  clearCaptcha();
  resetOtp();
  $("gvNum").readOnly = $("gvSend").disabled = verifyButton.disabled = false;
  for (const id of ["authForm", "gvPhoneForm", "custForm", "setForm", "obForm"]) $(id).reset();
  for (const id of ["sMsg", "obMsg", "profileName", "profileEmail", "pShop", "pAvatar", "pType", "pCity", "pPlan"])
    $(id).textContent = "";
  $("custForm").querySelector("button").disabled = false;
  $("authScreen").classList.toggle("hidden", !!user);
  $("appRoot").classList.toggle("hidden", !user);
  $("appRoot").classList.toggle("flex", !!user);
  $("gvOnboard").classList.add("hidden");
  $("obSetup").classList.add("hidden");
  $("obForm").classList.remove("hidden");
  $("storageBanner").classList.add("hidden");
  $("helpBox").classList.add("hidden");
  showEmail(false);
  setAuthMode("login");
  startAssistant(user, session.signal);
  resetLedger();
  showCustomers();
  if (user) {
    applyProfile({});
    listenToShop(user);
  } else refresh();
}

window.logoutUser = async () => {
  try {
    await signOut(auth);
  } catch {
    showToast("Could not sign out. Please try again.", "error");
  }
};
onAuthStateChanged(auth, openSession);

// Keep locality searches on this device. Free text is accepted for smaller areas.
let districtData;
const fold = (value) => value.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
for (const input of [$("sCity"), $("obCity")]) {
  async function suggest() {
    const query = fold(input.value.trim());
    $("districtList").replaceChildren();
    if (query.length < 2) return;
    try {
      districtData ??= fetch("/districts.json").then((r) => r.json());
      const names = await districtData;
      if (input !== document.activeElement || query !== fold(input.value.trim())) return;
      const matches = names.filter(
        (name) =>
          fold(name.split(",")[0])
            .split(/[ -]/)
            .some((part) => part.startsWith(query)) || fold(name).startsWith(query),
      );
      $("districtList").replaceChildren(...matches.map((name) => new Option(name, name)));
    } catch {
      districtData = null;
    }
  }
  input.addEventListener("input", suggest);
  input.addEventListener("focus", suggest);
}
