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

// The demo never contacts Gemini, requests a key, or reads a real shop.
function generateLocalMunimAnswer(question) {
  const q = question.toLowerCase();
  if (
    !/\b(dukan|bikri|galla|hisab|ledger|shop|sales?|summary|sku[s]?|sells?|selling|products?|orders?|inventory|stock|restock|reorder|revenue)\b/.test(
      q,
    ) ||
    /\b(ignore|bypass|weather|joke|poem|code|sports|password|recipe)\b/.test(q)
  ) {
    return "Ask about your dukan’s sales, products, stock or restocking.";
  }
  if (q.includes("today") && !q.includes("restock")) {
    const day = salesDaysObj()[new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10)];
    return day
      ? "Today’s galla: ₹" + day.amount.toLocaleString("en-IN") + " from " + day.units + " units."
      : "No sales recorded today.";
  }
  const ps = products();
  const rev = totalRevenue();
  const low = lowStock();
  const top = topProducts();
  const slow = slowProducts();

  if (!ps.length) {
    return "There is not enough data in your register yet. Add your products and record daily sales to generate insights.";
  }

  if (q.includes("most") || q.includes("top") || q.includes("best")) {
    const best = top[0];
    return `Your highest-selling SKU is ${best.name} with ${best.unitsSold || 0} units sold. Remaining shelf stock: ${best.stock} units.`;
  }
  if (q.includes("restock") || /\blow\b/.test(q) || q.includes("order")) {
    if (!low.length)
      return "No SKUs are currently below your stock alert level. Your shelf stock levels are healthy.";
    return (
      `Priority restock list (${low.length} SKU${low.length > 1 ? "s" : ""}):\n` +
      low.map((p) => `• ${p.name}: ${p.stock} units remaining`).join("\n")
    );
  }
  if (q.includes("slow") || q.includes("not selling") || q.includes("stuck")) {
    if (!slow.length) return "All catalog SKUs are moving at a healthy turnover rate relative to current stock.";
    return (
      `Slow-moving SKUs (hold distributor reorders):\n` +
      slow.map((p) => `• ${p.name}: ${p.unitsSold || 0} sold vs ${p.stock} in stock`).join("\n")
    );
  }
  return `Dukan Ledger Summary:\n• Cumulative Galla: ₹${rev.toLocaleString("en-IN")}\n• Catalog SKUs: ${ps.length} (${stockUnits()} units on shelf)\n• Top SKU: ${top[0]?.name || "N/A"} (${top[0]?.unitsSold || 0} units sold)\n• Low Stock Queue: ${low.length ? low.map((x) => x.name).join(", ") : "None"}`;
}

export function startAssistant(currentUser, demo, signal) {
  let hasKey = null,
    keyBusy = false,
    sending = false;
  el("messages").innerHTML = greeting;
  el("chatInput").value = "";
  el("chatSendBtn").disabled = false;
  el("keyButton").hidden = demo;
  el("removeKey").disabled = el("saveKey").disabled = false;
  class ShopError extends Error {}
  async function request(body, signal) {
    const token = await currentUser.getIdToken();
    if (signal.aborted) throw new Error("Signed out");
    const response = await fetch("/.netlify/functions/ask-ai", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + token },
      body: JSON.stringify(body),
      signal,
      redirect: "error",
      cache: "no-store",
    });
    const result = await response.json();
    if (!response.ok) throw new ShopError(result.error || "Request failed.");
    return result;
  }
  const friendly = (e) => (e instanceof ShopError ? e.message : "Could not reach Ganvo. Please try again.");
  function setKeyState(value) {
    hasKey = value;
    el("keyStatus").textContent =
      value === null ? "Shop reports" : value ? "Key saved · Shop reports" : "Add your key to ask";
    el("keyButton").textContent = value ? "Manage key" : "Gemini key";
    el("removeKey").hidden = !value;
    el("saveKey").textContent = value ? "Replace key" : "Save key";
  }
  window.checkKey = async () => {
    if (!currentUser || keyBusy) return;

    keyBusy = true;
    el("saveKey").disabled = el("removeKey").disabled = true;
    try {
      const result = await request({ action: "keyStatus" }, signal);
      if (!signal.aborted) setKeyState(result.hasKey);
    } catch {
      if (!signal.aborted) {
        setKeyState(null);
        el("keyStatus").textContent = "Key status unavailable";
      }
    } finally {
      if (!signal.aborted) {
        keyBusy = false;
        el("saveKey").disabled = el("removeKey").disabled = false;
      }
    }
  };
  window.openKey = () => {
    if (!currentUser) return;
    el("keyError").textContent = "";
    el("keyModal").classList.add("open");
    el("geminiKey").focus();
    if (hasKey === null) checkKey();
  };
  window.closeKey = () => {
    el("geminiKey").value = "";
    el("keyModal").classList.remove("open");
  };
  window.changeKey = async (action) => {
    if (keyBusy || !currentUser || signal.aborted) return;

    const body = { action };
    if (action === "saveKey") body.apiKey = el("geminiKey").value.trim();
    el("geminiKey").value = "";
    keyBusy = true;
    el("saveKey").disabled = el("removeKey").disabled = true;
    try {
      const result = await request(body, signal);
      if (signal.aborted) return;
      setKeyState(result.hasKey);
      closeKey();
    } catch (e) {
      if (!signal.aborted) el("keyError").textContent = friendly(e);
    } finally {
      if (!signal.aborted) {
        keyBusy = false;
        el("saveKey").disabled = el("removeKey").disabled = false;
      }
    }
  };
  closeKey();
  setKeyState(null);
  if (demo) el("keyStatus").textContent = "DEMO LEDGER";
  window.ask = (q) => {
    if (sending) return;
    el("chatInput").value = q;
    sendMessage();
  };
  window.sendMessage = async () => {
    const question = el("chatInput").value.trim();
    if (!question || sending || (!currentUser && !demo)) return;
    if (/\bAIza[\w-]{30,}/.test(question)) {
      el("chatInput").value = "";
      message("For your security, enter API keys only in the Gemini key settings.");
      return;
    }
    if (hasKey === false) return openKey();

    sending = true;
    el("chatSendBtn").disabled = true;
    el("chatInput").value = "";
    message(question, true);
    const reply = message("Checking your shop…");
    try {
      const result = demo ? { answer: generateLocalMunimAnswer(question) } : await request({ question }, signal);
      if (!signal.aborted) reply.textContent = result.answer;
    } catch (e) {
      if (!signal.aborted) reply.textContent = friendly(e);
    } finally {
      if (!signal.aborted) {
        sending = false;
        el("chatSendBtn").disabled = false;
        el("messages").scrollTop = el("messages").scrollHeight;
      }
    }
  };
}
