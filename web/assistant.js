import { plans } from "./plans.js";
const el = (id) => document.getElementById(id);
const greeting = el("messages").innerHTML;

function message(text, owner = false) {
  const row = document.createElement("div");
  row.className = owner ? "flex items-start justify-end gap-2.5" : "flex items-start gap-3 max-w-[85%]";
  const avatar = document.createElement("div");
  avatar.className =
    "w-7 h-7 rounded-md border font-mono font-semibold text-[11px] flex items-center justify-center shrink-0 mt-0.5 " +
    (owner ? "bg-paper border-rule text-ink" : "bg-terracotta-tint border-terracotta-border text-terracotta");
  avatar.textContent = owner ? el("profileAvatar").textContent : "GS";
  const bubble = document.createElement("div");
  bubble.className =
    "msg-bubble whitespace-pre-wrap rounded-xl px-4 py-3 text-xs sm:text-sm leading-relaxed " +
    (owner
      ? "bg-terracotta text-white rounded-tr-none max-w-[80%]"
      : "bg-surface border border-rule rounded-tl-none text-ink shadow-hairline");
  bubble.textContent = text;
  if (owner) row.append(bubble, avatar);
  else row.append(avatar, bubble);
  el("messages").append(row);
  el("messages").scrollTop = el("messages").scrollHeight;
  return bubble;
}

const quick = {
  top: [
    "Which product sells the most?",
    () => {
      const best = topProducts()[0];
      return best?.unitsSold
        ? best.name + " leads with " + best.unitsSold + " sold and " + best.stock + " left."
        : "No product sales recorded yet.";
    },
  ],
  restock: [
    "What should I restock today?",
    () => {
      if (!products().length) return "Add products to get stock alerts.";
      return (
        lowStock()
          .map((p) => p.name + " · " + p.stock + " left")
          .join("\n") || "All products are above the restock threshold."
      );
    },
  ],
  slow: [
    "Which items are slow-moving?",
    () => {
      if (!products().length) return "Add products to review stock movement.";
      return (
        slowProducts()
          .map((p) => p.name + " · " + p.unitsSold + " sold, " + p.stock + " left")
          .join("\n") || "No slow-moving items found."
      );
    },
  ],
  today: [
    "Give me today’s dukan summary",
    () => {
      const day = salesDaysObj()[new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10)];
      return (
        (day
          ? "Today’s sales are ₹" + day.amount.toLocaleString("en-IN") + " from " + day.units + " units."
          : "No sales recorded today.") +
        "\n" +
        lowStock().length +
        " products need restocking."
      );
    },
  ],
};
function loadCheckout() {
  if (window.Razorpay) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "https://checkout.razorpay.com/v1/checkout.js";
    script.onload = () => resolve();
    script.onerror = () => {
      script.remove();
      reject(new Error("Checkout unavailable"));
    };
    document.head.append(script);
  });
}
const money = (paise) => "₹" + (paise / 100).toLocaleString("en-IN");
const expiry = (time) =>
  new Date(time).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" }) +
  " IST";

export function startAssistant(currentUser, signal) {
  let status = null,
    sending = false,
    buying = false,
    revision = 0,
    checkout,
    timer;
  const dialog = el("planModal");
  dialog.close();
  el("messages").innerHTML = greeting;
  el("chatInput").value = "";
  el("planBalance").textContent = "";
  el("planExpiry").replaceChildren();
  el("packList").replaceChildren();
  el("paymentStatus").textContent = "";
  signal.addEventListener(
    "abort",
    () => {
      clearTimeout(timer);
      checkout?.close?.();
    },
    { once: true },
  );
  class ShopError extends Error {}
  const friendly = (e) => (e instanceof ShopError ? e.message : "Could not reach Ganvo. Please try again.");
  async function request(body) {
    const token = await currentUser.getIdToken();
    signal.throwIfAborted();
    const response = await fetch("/.netlify/functions/ask-ai", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer " + token,
        ...(window.ganvoAppToken ? { "X-Firebase-AppCheck": await window.ganvoAppToken() } : {}),
      },
      body: JSON.stringify(body),
      signal,
      redirect: "error",
      cache: "no-store",
    });
    const data = await response.json();
    signal.throwIfAborted();
    if (!response.ok) throw new ShopError(data.error || "Request failed.");
    return data;
  }
  function draw() {
    const balance = status?.credits ?? 0;
    const canChat = !!status?.ready && status.paid && balance > 0;
    const label = balance + " credit" + (balance === 1 ? "" : "s") + " left";
    el("creditStatus").textContent = balance ? label : "Free Quick Queries";
    el("chatBar").classList.toggle("hidden", !canChat);
    el("unlockChat").classList.toggle("hidden", canChat);
    el("unlockChat").textContent = balance ? "Chat unavailable · Check plan" : "Unlock chat with Ganvo AI";
    el("chatInput").disabled = el("chatSendBtn").disabled = !canChat || sending;
    el("planBalance").textContent = status ? label : "Checking credits…";
    el("refreshPlans").disabled = buying;
    if (status) el("pPlan").textContent = status.paid ? "Paid" : "Free";
    el("planExpiry").replaceChildren(
      ...(status?.current || []).map((pass) => {
        const line = document.createElement("p");
        line.textContent =
          pass.credits + (pass.credits === 1 ? " credit expires " : " credits expire ") + expiry(pass.expiresAt);
        return line;
      }),
    );
    el("packList").replaceChildren(
      ...(status?.plans || plans).map((pack) => {
        const button = document.createElement("button");
        button.type = "button";
        button.dataset.pack = pack.id;
        const used = pack.id === "trial" && status?.trialUsed;
        button.disabled = used || buying || !status?.checkout;
        button.className =
          "flex items-center text-left justify-between gap-3 w-full border border-terracotta-border rounded-lg p-3 hover:bg-terracotta-tint";
        const title = document.createElement("span");
        title.className = "text-sm font-semibold";
        title.textContent = pack.label;
        const details = document.createElement("span");
        details.className = "block text-xs font-normal text-ink-secondary mt-1";
        details.textContent =
          pack.credits.toLocaleString("en-IN") +
          (pack.credits === 1 ? " credit" : " credits") +
          (pack.id === "trial" ? " · Once per account" : "");
        const price = document.createElement("strong");
        price.className = "text-terracotta text-sm";
        price.textContent = used ? "Used" : "Buy " + money(pack.amount);
        title.append(details);
        button.append(title, price);
        button.onclick = () => purchase(pack);
        return button;
      }),
    );
  }
  function updateStatus(data) {
    revision++;
    status = data;
    draw();
    clearTimeout(timer);
    if (data.current.length) {
      const delay = Math.min(...data.current.map((p) => p.expiresAt)) - Date.now();
      timer = setTimeout(() => window.checkPlan(), Math.max(60000, Math.min(delay + 1000, 2147483647)));
    }
  }
  window.checkPlan = async () => {
    if (!currentUser || buying || signal.aborted) return;
    const seq = ++revision;
    el("paymentStatus").textContent = "Checking your plan…";
    try {
      const data = await request({ action: "aiStatus" });
      if (seq !== revision) return;
      updateStatus(data);
      el("paymentStatus").textContent = data.checkout
        ? ""
        : "Checkout is not available yet. You can still use Quick Queries.";
    } catch (e) {
      if (signal.aborted || seq !== revision) return;
      el("planBalance").textContent = "Balance unavailable";
      el("paymentStatus").textContent = friendly(e);
    }
  };
  window.openPlans = () => {
    if (!currentUser || signal.aborted) return;
    if (!dialog.open) dialog.showModal();
    window.checkPlan();
  };
  el("refreshPlans").onclick = window.checkPlan;
  el("openAssistant").onclick = () => {
    dialog.close();
    showPage("assistant");
  };
  async function purchase(pack) {
    if (buying || signal.aborted) return;
    buying = true;
    revision++;
    draw();
    el("paymentStatus").textContent = "Opening Razorpay…";
    let submitted = false;
    const done = (text) => {
      if (signal.aborted) return;
      buying = false;
      checkout = null;
      draw();
      if (!dialog.open) dialog.showModal();
      el("paymentStatus").textContent = text;
    };
    try {
      await loadCheckout();
      signal.throwIfAborted();
      if (!dialog.open) {
        buying = false;
        draw();
        return;
      }
      const order = await request({ action: "createOrder", pack: pack.id });
      if (!dialog.open) {
        buying = false;
        draw();
        return;
      }
      if (order.amount !== pack.amount || order.currency !== "INR")
        throw new ShopError("Price changed. Refresh plans before paying.");
      checkout = new window.Razorpay({
        key: order.keyId,
        order_id: order.orderId,
        amount: order.amount,
        currency: order.currency,
        name: "Ganvo AI",
        description: pack.label + " · " + pack.credits + (pack.credits === 1 ? " credit" : " credits"),
        theme: { color: "#C2410C" },
        modal: {
          ondismiss: () => {
            if (!submitted) done("Checkout closed. Refresh to check your balance.");
          },
        },
        handler: async (result) => {
          if (signal.aborted || submitted) return;
          submitted = true;
          try {
            const data = await request({
              action: "confirmOrder",
              orderId: order.orderId,
              paymentId: result.razorpay_payment_id,
              signature: result.razorpay_signature,
            });
            updateStatus(data);
            buying = false;
            checkout = null;
            showPage("assistant");
            showToast("Payment confirmed · " + el("planBalance").textContent);
            el("chatInput").focus();
          } catch {
            done("Payment confirmation is pending. Refresh your credits before paying again.");
          }
        },
      });
      dialog.close();
      checkout.open();
    } catch (e) {
      done(friendly(e));
    }
  }
  window.quickQuery = (id) => {
    if (!currentUser || signal.aborted || isLoading() || !Object.hasOwn(quick, id)) return;
    const [question, answer] = quick[id];
    message(question, true);
    message(answer());
    if (matchMedia("(max-width:1023px)").matches) el("messages").scrollIntoView({ block: "center" });
  };
  window.sendMessage = async () => {
    const question = el("chatInput").value.trim();
    if (!question || signal.aborted || sending || !currentUser) return;
    if (!status?.paid || !status.ready || status.credits < 1) return openPlans();
    el("chatInput").value = "";
    if (/\bAIza[\w-]{30,}/.test(question)) return message("Never paste API keys in chat.");
    sending = true;
    draw();
    message(question, true);
    const reply = message("Checking your shop…");
    try {
      const result = await request({ question });
      reply.textContent = result.answer;
      if (result.current) updateStatus({ ...status, ...result });
    } catch (e) {
      if (!signal.aborted) {
        reply.textContent = friendly(e);
        window.checkPlan();
      }
    } finally {
      if (!signal.aborted) {
        sending = false;
        draw();
        el("messages").scrollTop = el("messages").scrollHeight;
      }
    }
  };
  draw();
}
