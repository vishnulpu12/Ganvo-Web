const pages = ["dashboard", "products", "sales", "inventory", "assistant", "customers", "reports", "settings"];
const pagePaths = {
  dashboard: "/",
  products: "/billing",
  sales: "/sales",
  inventory: "/inventory",
  assistant: "/assistant",
  customers: "/customers",
  reports: "/reports",
  settings: "/settings",
};
let activePage = "dashboard";

function restorePageFromUrl() {
  const pathname = location.pathname.replace(/\/$/, "") || "/";
  const page = pages.find((id) => pagePaths[id] === pathname) || "dashboard";
  const url = pagePaths[page] + location.search + location.hash;
  if (location.pathname !== pagePaths[page] || location.href.endsWith("?")) {
    history.replaceState(history.state, "", url);
  }
  showPage(page, false);
}

window.addEventListener("popstate", restorePageFromUrl);
const saleCart = new Map();
let savingSale = false;
let activeRestockProductId = null;
let activeDeleteProductId = null;
let charts = {};

function updateIstBadge() {
  const el = document.getElementById("istDateBadge");
  if (!el) return;
  const now = new Date();
  const formatted = now.toLocaleDateString("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
  el.textContent = `${formatted} • IST`;
}
updateIstBadge();

function showToast(msg, type = "success") {
  const box = document.getElementById("toastBox");
  const id = "toast-" + Date.now();
  const styleClass = type === "error" ? "bg-crimson-ink text-white" : "bg-ink text-white border border-white/10";
  const iconSvg =
    type === "error"
      ? '<svg class="w-3.5 h-3.5 shrink-0" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>'
      : '<svg class="w-3.5 h-3.5 shrink-0" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><polyline points="20 6 9 17 4 12"/></svg>';

  box.insertAdjacentHTML(
    "beforeend",
    `
    <div id="${id}" class="pointer-events-auto px-3.5 py-2 rounded-lg shadow-sheet text-xs font-medium flex items-center gap-2 ${styleClass}">
      ${iconSvg}
      <span>${escapeHtml(msg)}</span>
    </div>
  `,
  );
  setTimeout(() => document.getElementById(id)?.remove(), 3000);
}

function showPage(id, updateHistory = true) {
  if (!pages.includes(id)) return;
  if (updateHistory && location.pathname !== pagePaths[id]) {
    const depth = history.state?.ganvoDepth ?? 0;
    history.pushState({ ganvoDepth: depth + 1 }, "", pagePaths[id] + location.search);
  }
  if (id !== activePage) resetSearches();
  document.getElementById("moreMenu").close();
  activePage = id;
  if (id === "dashboard" && !isLoading()) renderDashboardStats();
  window.onNavigate?.(id);
  window.scrollTo(0, 0);
  pages.forEach((p) => {
    const el = document.getElementById(p);
    if (el) el.classList.toggle("hidden", p !== id);
  });

  document.querySelectorAll(".nav-item").forEach((btn) => {
    const isMatch = btn.getAttribute("data-nav") === id;
    btn.className = isMatch
      ? "nav-item w-full flex items-center gap-3 px-3 py-2 rounded-lg text-[13px] font-semibold bg-terracotta-tint text-terracotta border border-terracotta-border transition-colors"
      : "nav-item w-full flex items-center gap-3 px-3 py-2 rounded-lg text-[13px] font-medium text-ink-secondary hover:bg-paper hover:text-ink border border-transparent transition-colors";
  });

  const tab = ["sales", "assistant", "reports", "settings"].includes(id) ? "more" : id;
  document.querySelectorAll(".mnav-item").forEach((btn) => {
    const isMatch = btn.dataset.mnav === tab;
    btn.className = isMatch
      ? "mnav-item flex flex-col items-center gap-0.5 py-1 px-2 rounded text-terracotta text-[10px] font-semibold"
      : "mnav-item flex flex-col items-center gap-0.5 py-1 px-2 rounded text-ink-secondary text-[10px] font-medium";
  });

  setTimeout(renderCharts, 30);
}

function escapeHtml(s) {
  return String(s).replace(
    /[&<>"']/g,
    (m) =>
      ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#039;",
      })[m],
  );
}

// Category-coded two-letter ledger monogram badge (zero emojis)
function productMonogram(p) {
  const words = String(p.name || "IT")
    .trim()
    .split(/\s+/);
  const code =
    words.length > 1
      ? (words[0][0] + words[1][0]).toUpperCase()
      : String(p.name || "IT")
          .slice(0, 2)
          .toUpperCase();

  const catStyles = {
    Grocery: "bg-terracotta-tint border-terracotta-border text-terracotta",
    Dairy: "bg-ochre-tint border-ochre-border text-ochre-ink",
    Snacks: "bg-[#FFF2E3] border-[#EFCFB5] text-ink",
    Beverages: "bg-emerald-tint border-emerald-border text-emerald-ink",
    Food: "bg-ochre-tint border-ochre-border text-ochre-ink",
    "Personal Care": "bg-paper border-rule text-ink-secondary",
  };
  const cls = Object.hasOwn(catStyles, p.category)
    ? catStyles[p.category]
    : "bg-paper border-rule text-ink-secondary";
  const monogram = `<span class="w-7 h-7 rounded-md border ${cls} font-mono text-[10px] font-semibold inline-flex items-center justify-center shrink-0 tracking-tight">${escapeHtml(code)}</span>`;
  const url = window.productPhotoUrl?.(p.photo);
  if (!url) return monogram;
  return `<span class="product-photo">${monogram}<img src="${url}" alt="" loading="lazy" onerror="this.remove()"></span>`;
}

function products() {
  return window.__getProducts ? window.__getProducts() : [];
}
function salesDaysObj() {
  return window.__getSalesDays ? window.__getSalesDays() : {};
}
function isLoading() {
  return window.__isLoading ? window.__isLoading() : true;
}
function totalRevenue() {
  return Object.values(salesDaysObj()).reduce((s, d) => s + (d.amount || 0), 0);
}
function totalUnits() {
  return Object.values(salesDaysObj()).reduce((s, d) => s + (d.units || 0), 0);
}
function stockUnits() {
  return products().reduce((s, p) => s + (+p.stock || 0), 0);
}
function lowStock() {
  return products().filter((p) => (+p.stock || 0) < (window.__gvLimit || 8));
}
function topProducts() {
  return [...products()].sort((a, b) => (b.unitsSold || 0) - (a.unitsSold || 0)).slice(0, 5);
}
function slowProducts() {
  return products().filter((p) => (p.unitsSold || 0) < (p.stock || 0) * 0.5);
}
function dayKeys() {
  return Object.keys(salesDaysObj()).sort();
}

const SVG_ICONS = {
  rupee:
    '<svg class="w-4 h-4" fill="none" stroke="currentColor" stroke-width="1.75" viewBox="0 0 24 24"><path d="M6 3h12"/><path d="M6 8h12"/><path d="m6 13 8.5 8"/><path d="M6 13h3"/><path d="M9 13c6.667 0 6.667-10 0-10"/></svg>',
  box: '<svg class="w-4 h-4" fill="none" stroke="currentColor" stroke-width="1.75" viewBox="0 0 24 24"><path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z"/><path d="m3.3 7 8.7 5 8.7-5"/><path d="M12 22V12"/></svg>',
  layers:
    '<svg class="w-4 h-4" fill="none" stroke="currentColor" stroke-width="1.75" viewBox="0 0 24 24"><polygon points="12 2 2 7 12 12 22 7 12 2"/><polyline points="2 17 12 22 22 17"/><polyline points="2 12 12 17 22 12"/></svg>',
  alert:
    '<svg class="w-4 h-4" fill="none" stroke="currentColor" stroke-width="1.75" viewBox="0 0 24 24"><path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>',
  trendUp:
    '<svg class="w-4 h-4" fill="none" stroke="currentColor" stroke-width="1.75" viewBox="0 0 24 24"><polyline points="23 6 13.5 15.5 8.5 10.5 1 18"/><polyline points="17 6 23 6 23 12"/></svg>',
  trendDown:
    '<svg class="w-4 h-4" fill="none" stroke="currentColor" stroke-width="1.75" viewBox="0 0 24 24"><polyline points="23 18 13.5 8.5 8.5 13.5 1 6"/><polyline points="17 18 23 18 23 12"/></svg>',
  avg: '<svg class="w-4 h-4" fill="none" stroke="currentColor" stroke-width="1.75" viewBox="0 0 24 24"><line x1="18" y1="20" x2="18" y2="10"/><line x1="12" y1="20" x2="12" y2="4"/><line x1="6" y1="20" x2="6" y2="14"/></svg>',
};

function statCard(label, svgIcon, val, subHtml, tone = "neutral") {
  const toneMap = {
    terracotta: "bg-terracotta-tint text-terracotta border-terracotta-border",
    emerald: "bg-emerald-tint text-emerald-ink border-emerald-border",
    ochre: "bg-ochre-tint text-ochre-ink border-ochre-border",
    neutral: "bg-paper text-ink-secondary border-rule",
  };
  return `
    <div class="bg-surface border border-rule rounded-xl p-5 shadow-hairline">
      <div class="flex items-center justify-between">
        <span class="font-mono text-[10px] font-semibold uppercase tracking-wider text-ink-secondary">${label}</span>
        <div class="w-7 h-7 rounded-md border ${toneMap[tone] || toneMap.neutral} flex items-center justify-center">
          ${svgIcon}
        </div>
      </div>
      <div class="font-mono font-semibold text-2xl text-ink tabular mt-3 tracking-tight">${val}</div>
      <div class="text-[11px] text-ink-muted mt-1.5 min-h-[16px]">${subHtml || ""}</div>
    </div>
  `;
}

function skeletonCard() {
  return `
    <div class="bg-surface border border-rule rounded-xl p-5 shadow-hairline">
      <div class="skel h-3 w-1/2"></div>
      <div class="skel h-7 w-2/3 my-3.5"></div>
      <div class="skel h-3 w-1/3"></div>
    </div>
  `;
}

function skeletonRows(cols, count = 3) {
  return Array.from(
    { length: count },
    () =>
      `<tr>${Array.from({ length: cols }, () => `<td class="py-3.5 px-5"><div class="skel h-3.5 w-4/5"></div></td>`).join("")}</tr>`,
  ).join("");
}

function renderDashboardStats() {
  const today = salesDaysObj()[window.shopDate()];
  document.getElementById("dashStats").innerHTML =
    statCard(
      "Today’s sales",
      SVG_ICONS.rupee,
      "₹" + (today?.amount ?? 0).toLocaleString("en-IN"),
      (today?.units ?? 0) + " units sold",
      "terracotta",
    ) +
    statCard(
      "Total udhar",
      SVG_ICONS.layers,
      "₹" + window.totalDue().toLocaleString("en-IN"),
      "Outstanding balance",
      "emerald",
    ) +
    statCard(
      "Low stock",
      SVG_ICONS.alert,
      lowStock().length,
      "Products below " + (window.__gvLimit || 8) + " units",
      "ochre",
    );
}

window.renderAll = function renderAll() {
  const loading = isLoading();
  const rev = totalRevenue(),
    units = totalUnits(),
    stock = stockUnits(),
    low = lowStock(),
    ps = products();

  const limit = window.__gvLimit || 8;
  document.getElementById("limitLabel").textContent = limit;
  const navBadge = document.getElementById("navLowBadge");
  if (navBadge) {
    if (!loading && low.length > 0) {
      navBadge.textContent = low.length;
      navBadge.classList.remove("hidden");
    } else {
      navBadge.classList.add("hidden");
    }
  }

  if (loading) {
    Object.values(charts).forEach((chart) => chart.destroy());
    charts = {};
    document.getElementById("todayInsight").textContent = "Loading your register…";
    document.getElementById("dashStats").innerHTML = skeletonCard().repeat(3);
    document.getElementById("salesStats").innerHTML = skeletonCard().repeat(4);
    document.getElementById("invStats").innerHTML = skeletonCard().repeat(4);
    document.getElementById("topList").innerHTML = `<div class="skel h-9 w-full"></div>`.repeat(4);
    document.getElementById("alertsBox").innerHTML = `<div class="skel h-11 w-full"></div>`.repeat(3);
    document.getElementById("recentSalesBody").innerHTML = skeletonRows(3, 3);
    document.querySelector("#productTable tbody").innerHTML = skeletonRows(7, 4);
    document.getElementById("invBody").innerHTML = skeletonRows(6, 4);
    return;
  }

  renderDashboardStats();
  document.getElementById("salesStats").innerHTML =
    statCard(
      "Total Revenue",
      SVG_ICONS.rupee,
      "₹" + rev.toLocaleString("en-IN"),
      "Cumulative counter bikri",
      "terracotta",
    ) +
    statCard("Units Billed", SVG_ICONS.trendUp, units.toLocaleString("en-IN"), "Total items sold", "emerald") +
    statCard(
      "Avg Daily Galla",
      SVG_ICONS.avg,
      rev ? "₹" + Math.round(rev / Math.max(1, dayKeys().length)).toLocaleString("en-IN") : "₹0",
      `Across ${dayKeys().length} active day(s)`,
      "ochre",
    ) +
    statCard("Active SKUs", SVG_ICONS.box, ps.length, "In catalog", "neutral");

  document.getElementById("invStats").innerHTML =
    statCard("Total Stock", SVG_ICONS.layers, stock.toLocaleString("en-IN"), "Units available", "neutral") +
    statCard(
      "Low Stock (&lt; " + limit + ")",
      SVG_ICONS.alert,
      low.length,
      "Immediate reorder",
      low.length ? "ochre" : "emerald",
    ) +
    statCard(
      "Fast Moving",
      SVG_ICONS.trendUp,
      ps.filter((p) => (p.unitsSold || 0) > 60).length,
      "> 60 units sold",
      "emerald",
    ) +
    statCard("Slow Moving", SVG_ICONS.trendDown, slowProducts().length, "Hold distributor order", "neutral");

  // 2. Top Moving SKUs
  const maxSold = Math.max(1, ...ps.map((x) => x.unitsSold || 0));
  document.getElementById("topList").innerHTML =
    topProducts()
      .map((p) => {
        const pct = Math.round((100 * (p.unitsSold || 0)) / maxSold);
        return `
      <div data-product-name="${escapeHtml(p.name.toLowerCase())}" class="flex items-center gap-3">
        ${productMonogram(p)}
        <div class="flex-1 min-w-0">
          <div class="flex items-center justify-between text-xs">
            <span class="font-medium text-ink truncate">${escapeHtml(p.name)}</span>
            <span class="font-mono font-semibold text-ink tabular ml-2">${p.unitsSold || 0}</span>
          </div>
          <div class="w-full h-1.5 bg-paper border border-rule-subtle rounded-full overflow-hidden mt-1.5">
            <div class="h-full bg-terracotta rounded-full" style="width:${pct}%"></div>
          </div>
        </div>
      </div>
    `;
      })
      .join("") ||
    '<p class="text-xs text-ink-muted py-4">No SKUs recorded yet. Add items from Products &amp; Billing.</p>';

  // 3. Low Stock Attention Panel
  document.getElementById("alertsBox").innerHTML =
    low
      .map(
        (p) => `
    <div data-product-name="${escapeHtml(p.name.toLowerCase())}" class="p-3 rounded-lg bg-ochre-tint border border-ochre-border flex items-center justify-between gap-3">
      <div class="flex items-center gap-2.5 min-w-0">
        ${productMonogram(p)}
        <div class="min-w-0">
          <div class="text-xs font-semibold text-ink truncate">${escapeHtml(p.name)}</div>
          <div class="font-mono text-[11px] text-ochre-ink tabular">${p.stock} units remaining</div>
        </div>
      </div>
    </div>
  `,
      )
      .join("") ||
    `
    <div class="p-3.5 rounded-lg bg-emerald-tint border border-emerald-border text-xs text-emerald-ink font-medium">
      All catalog SKUs are adequately stocked.
    </div>
  `;

  // 4. Recent Daily Galla Table
  const recentKeys = dayKeys();
  document.getElementById("recentSalesBody").innerHTML = recentKeys.length
    ? recentKeys
        .slice(-4)
        .reverse()
        .map((k) => {
          const d = salesDaysObj()[k] || { date: k, amount: 0, units: 0 };
          return `
          <tr class="hover:bg-paper/70 transition-colors">
            <td class="py-2.5 px-5 font-mono text-xs text-ink font-medium tabular">${escapeHtml(d.date || k)}</td>
            <td class="py-2.5 px-5 font-mono text-xs text-ink-secondary tabular">${d.units || 0}</td>
            <td class="py-2.5 px-5 font-mono text-xs font-semibold text-emerald-ink text-right tabular">₹${(d.amount || 0).toLocaleString("en-IN")}</td>
          </tr>
        `;
        })
        .join("")
    : `<tr><td colspan="3" class="py-6 px-5 text-center text-xs text-ink-muted">No counter sales recorded yet.</td></tr>`;

  // 5. Products & Billing Table
  const tbody = document.querySelector("#productTable tbody");
  tbody.innerHTML = ps.length
    ? ps
        .map((p) => {
          let badge =
            '<span class="px-2 py-0.5 rounded bg-emerald-tint border border-emerald-border font-mono text-[10px] font-semibold text-emerald-ink">Fast Moving</span>';
          if ((p.stock || 0) < limit) {
            badge =
              '<span class="px-2 py-0.5 rounded bg-crimson-tint border border-crimson-border font-mono text-[10px] font-semibold text-crimson-ink">Low Stock</span>';
          } else if ((p.unitsSold || 0) < (p.stock || 0) * 0.5) {
            badge =
              '<span class="px-2 py-0.5 rounded bg-ochre-tint border border-ochre-border font-mono text-[10px] font-semibold text-ochre-ink">Slow Moving</span>';
          }
          return `
      <tr data-product-name="${escapeHtml(p.name.toLowerCase())}" data-barcode="${escapeHtml((p.barcode || "").toLowerCase())}" data-category="${escapeHtml(categoryKey(p.category))}" class="hover:bg-paper/80 transition-colors">
        <td class="py-3 px-5 font-medium text-ink">
          <div class="flex items-center gap-2.5">
            ${productMonogram(p)}
            <span>${escapeHtml(p.name)}</span>
          </div>
        </td>
        <td class="py-3 px-4 text-xs text-ink-secondary">${escapeHtml(p.category)}</td>
        <td class="py-3 px-4 font-mono text-xs font-medium text-ink text-right tabular">₹${(p.price || 0).toLocaleString("en-IN")}</td>
        <td class="py-3 px-4 font-mono text-xs font-semibold text-right ${(p.stock || 0) < limit ? "text-crimson-ink" : "text-ink"} tabular">${p.stock}</td>
        <td class="py-3 px-4 font-mono text-xs text-ink-secondary text-right tabular">${p.unitsSold || 0}</td>
        <td class="py-3 px-4">${badge}</td>
        <td class="py-3 px-5 text-right whitespace-nowrap space-x-1.5">
          <button onclick="recordSale(this.dataset.id)" data-id="${escapeHtml(p.id)}"
            class="px-2.5 py-1 rounded-md bg-terracotta hover:bg-terracotta-hover text-white font-mono text-[11px] font-semibold transition-colors">
            + Add to bill
          </button>
        </td>
      </tr>
    `;
        })
        .join("")
    : `<tr><td colspan="7" class="py-10 text-center text-xs text-ink-muted">No products yet. Add products under Stock &amp; Restock.</td></tr>`;

  // 6. Stock & Restock Table
  document.getElementById("invBody").innerHTML = ps.length
    ? ps
        .map((p) => {
          const demand =
            (p.unitsSold || 0) > 60
              ? '<span class="px-2 py-0.5 rounded bg-emerald-tint border border-emerald-border font-mono text-[10px] font-semibold text-emerald-ink">High</span>'
              : '<span class="px-2 py-0.5 rounded bg-paper border border-rule font-mono text-[10px] font-semibold text-ink-secondary">Moderate</span>';
          let rec =
            '<span class="px-2 py-0.5 rounded bg-paper border border-rule font-mono text-[10px] font-semibold text-ink-secondary">Balanced</span>';
          if ((p.stock || 0) < limit) {
            rec =
              '<span class="px-2 py-0.5 rounded bg-crimson-tint border border-crimson-border font-mono text-[10px] font-semibold text-crimson-ink">Reorder Now</span>';
          } else if ((p.unitsSold || 0) < (p.stock || 0) * 0.4) {
            rec =
              '<span class="px-2 py-0.5 rounded bg-ochre-tint border border-ochre-border font-mono text-[10px] font-semibold text-ochre-ink">Hold Order</span>';
          }
          return `
      <tr data-product-name="${escapeHtml(p.name.toLowerCase())}" data-barcode="${escapeHtml((p.barcode || "").toLowerCase())}" data-category="${escapeHtml(categoryKey(p.category))}" class="hover:bg-paper/80 transition-colors">
        <td class="py-3 px-5 font-medium text-ink">
          <div class="flex items-center gap-2.5">
            ${productMonogram(p)}
            <span>${escapeHtml(p.name)}</span>
          </div>
        </td>
        <td class="py-3 px-4 font-mono text-xs font-semibold text-right tabular">${p.stock}</td>
        <td class="py-3 px-4 font-mono text-xs text-ink-secondary text-right tabular">${p.unitsSold || 0}</td>
        <td class="py-3 px-4">${demand}</td>
        <td class="py-3 px-4">${rec}</td>
        <td class="py-3 px-5 text-right whitespace-nowrap space-x-1.5">
          <button onclick="openRestockModal(this.dataset.id)" data-id="${escapeHtml(p.id)}" class="px-2.5 py-1 rounded-md bg-emerald-tint hover:bg-emerald-100 border border-emerald-border font-mono text-[11px] font-semibold text-emerald-ink transition-colors">+ Add Stock</button>
          <button onclick="openEditProduct(this.dataset.id)" data-id="${escapeHtml(p.id)}" aria-label="Edit product" title="Edit product"
            class="p-1.5 rounded-md hover:bg-paper text-ink-secondary inline-flex items-center justify-center align-middle">
            <svg class="w-4 h-4" fill="none" stroke="currentColor" stroke-width="1.75" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 19h9M4 20l1-5L16 4l4 4L9 19l-5 1ZM14 6l4 4"/></svg>
          </button>
          <button onclick="openDeleteModal(this.dataset.id)" aria-label="Remove SKU" data-id="${escapeHtml(p.id)}" class="p-1 rounded-md hover:bg-crimson-tint text-ink-muted hover:text-crimson-ink transition-colors inline-flex items-center justify-center align-middle">
            <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" stroke-width="1.75" viewBox="0 0 24 24"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
          </button>
        </td>
      </tr>
    `;
        })
        .join("")
    : `<tr><td colspan="6" class="py-10 text-center text-xs text-ink-muted">No inventory items recorded.</td></tr>`;

  // 7. Sahayak Ledger Note
  const li = low[0];
  document.getElementById("todayInsight").innerHTML = li
    ? `<h4 class="font-mono text-[10px] font-semibold uppercase tracking-wider text-ochre-ink">Priority Restock</h4>
       <p class="text-xs text-ink mt-1.5 leading-relaxed"><strong>${escapeHtml(li.name)}</strong> is down to <span class="font-mono font-semibold tabular">${li.stock}</span> units. Add to distributor order list.</p>`
    : ps.length
      ? `<h4 class="font-mono text-[10px] font-semibold uppercase tracking-wider text-emerald-ink">Register Healthy</h4>
         <p class="text-xs text-ink-secondary mt-1.5 leading-relaxed">All catalog SKUs have sufficient shelf stock. Continue logging daily counter bikri.</p>`
      : `<h4 class="font-mono text-[10px] font-semibold uppercase tracking-wider text-terracotta">Shubh Aarambh</h4>
         <p class="text-xs text-ink-secondary mt-1.5 leading-relaxed">Add your first SKU to begin tracking counter sales and stock movement.</p>`;

  updateCartSummary();
  if (saleIsOpen()) renderBill();
  refreshCategoryFilters();
  filterTable("products");
  filterTable("inventory");
  renderHistory();
  renderCharts();
};

function renderCharts() {
  if (isLoading() || typeof Chart === "undefined") return;
  const labels = dayKeys().slice(-7);
  const amounts = labels.map((k) => (salesDaysObj()[k] && salesDaysObj()[k].amount) || 0);

  const sc = document.getElementById("salesChart");
  const rc = document.getElementById("revenueChart");

  if (sc && activePage === "dashboard") {
    if (charts.sales) charts.sales.destroy();
    charts.sales = new Chart(sc, {
      type: "line",
      data: {
        labels,
        datasets: [
          {
            label: "Daily Bikri (₹)",
            data: amounts,
            borderWidth: 2,
            tension: 0.3,
            fill: true,
            backgroundColor: "rgba(194, 65, 12, 0.07)",
            borderColor: "#C2410C",
            pointRadius: 3.5,
            pointHoverRadius: 5,
            pointBackgroundColor: "#C2410C",
            pointBorderColor: "#FFFFFF",
            pointBorderWidth: 1.5,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: { display: false },
          tooltip: {
            backgroundColor: "#431407",
            titleFont: { family: "JetBrains Mono", size: 11 },
            bodyFont: { family: "JetBrains Mono", size: 12 },
            padding: 10,
            callbacks: { label: (ctx) => " ₹" + Number(ctx.raw).toLocaleString("en-IN") },
          },
        },
        scales: {
          x: {
            grid: { display: false },
            ticks: { color: "#7C4A37", font: { family: "JetBrains Mono", size: 10 } },
          },
          y: {
            grid: { color: "#FBEBDD" },
            ticks: {
              color: "#7C4A37",
              font: { family: "JetBrains Mono", size: 10 },
              callback: (v) => "₹" + (v >= 1000 ? v / 1000 + "k" : v),
            },
          },
        },
      },
    });
  }

  if (rc && activePage === "sales") {
    if (charts.rev) charts.rev.destroy();
    charts.rev = new Chart(rc, {
      type: "bar",
      data: {
        labels,
        datasets: [
          {
            label: "Revenue (₹)",
            data: amounts,
            backgroundColor: "#C2410C",
            hoverBackgroundColor: "#9A3412",
            borderRadius: 5,
            barPercentage: 0.48,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: { display: false },
          tooltip: {
            backgroundColor: "#431407",
            titleFont: { family: "JetBrains Mono", size: 11 },
            bodyFont: { family: "JetBrains Mono", size: 12 },
            padding: 10,
            callbacks: { label: (ctx) => " ₹" + Number(ctx.raw).toLocaleString("en-IN") },
          },
        },
        scales: {
          x: {
            grid: { display: false },
            ticks: { color: "#7C4A37", font: { family: "JetBrains Mono", size: 10 } },
          },
          y: {
            grid: { color: "#FBEBDD" },
            ticks: {
              color: "#7C4A37",
              font: { family: "JetBrains Mono", size: 10 },
              callback: (v) => "₹" + (v >= 1000 ? v / 1000 + "k" : v),
            },
          },
        },
      },
    });
  }
}

// Stock catalog editor
const categoryMenu = document.getElementById("newCat");
const createCategory = categoryMenu.querySelector("[data-create]");
const categoryName = document.getElementById("categoryName");
const defaultCategories = Array.from(categoryMenu.options)
  .filter((option) => option !== createCategory)
  .map((option) => option.value);
const categoryKey = (name) =>
  typeof name === "string" ? name.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase() : "";

function catalogCategories() {
  const names = new Map();
  for (const name of [...defaultCategories, ...products().map((product) => product.category)]) {
    const key = categoryKey(name);
    if (key && !names.has(key)) names.set(key, name.trim().replace(/\s+/g, " "));
  }
  return names;
}

function refreshCategoryFilters() {
  const categories = [...catalogCategories()].sort((a, b) => a[1].localeCompare(b[1], "en-IN"));
  for (const page of ["products", "inventory"]) {
    const filter = document.getElementById(page + "Category");
    const previous = filter.value;
    filter.replaceChildren(
      new Option("All categories", ""),
      ...categories.map(([key, name]) => new Option(name, key)),
    );
    filter.value = categories.some(([key]) => key === previous) ? previous : "";
  }
}

function toggleCategoryName() {
  const creating = createCategory.selected;
  document.getElementById("categoryNameField").hidden = !creating;
  if (creating) categoryName.focus();
}
categoryMenu.addEventListener("change", toggleCategoryName);

let editingProductId = null;
function openModal(item = null) {
  const save = document.getElementById("addProdSubmitBtn");
  if (save.dataset.saving === "true") return;
  editingProductId = item?.id ?? null;
  document.getElementById("productDialogTitle").textContent = item ? "Edit product" : "Add product";
  document.getElementById("newName").value = item?.name ?? "";
  document.getElementById("newBarcode").value = item?.barcode ?? "";
  document.getElementById("newPrice").value = item?.price ?? "";
  document.getElementById("newStock").value = "";
  const categories = catalogCategories();
  categoryMenu.replaceChildren(...Array.from(categories.values(), (name) => new Option(name)), createCategory);
  categoryMenu.value = categories.get(categoryKey(item?.category)) || "Grocery";
  categoryName.value = "";
  toggleCategoryName();
  document.getElementById("openingStockField").hidden = !!item;
  document.getElementById("productPhotoFields").hidden = !!item && !window.androidRequest;
  document.getElementById("productError").textContent = "";
  window.resetProductPhotos?.(item?.photo);
  save.textContent = item ? "Save changes" : "Save product";
  document.getElementById("modalBg").classList.add("open");
  document.getElementById("newName").focus();
}
function openEditProduct(id) {
  const item = products().find((product) => product.id === id);
  if (item) openModal(item);
}
function closeModal() {
  document.getElementById("modalBg").classList.remove("open");
  editingProductId = null;
  window.resetProductPhotos?.();
}
async function addProduct() {
  const name = document.getElementById("newName").value.trim().replace(/\s+/g, " ");
  const error = document.getElementById("productError");
  const id = editingProductId;
  error.textContent = "";
  if (!name || name.length > 99) {
    error.textContent = "Enter a product name up to 99 characters.";
    return;
  }
  const nameKey = window.productNameKey(name);
  if (products().some((product) => product.id !== id && window.productNameKey(product.name) === nameKey)) {
    error.textContent = "A product with that name already exists. Use a different name.";
    return;
  }
  const newCategory = categoryName.value.trim().replace(/\s+/g, " ");
  if (createCategory.selected && (!newCategory || newCategory.length > 99)) {
    error.textContent = "Enter a category name up to 99 characters.";
    categoryName.focus();
    return;
  }
  const category = createCategory.selected
    ? catalogCategories().get(categoryKey(newCategory)) || newCategory
    : categoryMenu.value;
  const price = document.getElementById("newPrice");
  const stock = document.getElementById("newStock");
  if (!price.reportValidity() || (!id && !stock.reportValidity())) return;
  const btn = document.getElementById("addProdSubmitBtn");
  if (btn.disabled) return;
  btn.dataset.saving = "true";
  btn.disabled = true;
  const signal = window.shopSignal;
  try {
    const product = { name, category, price: Number(price.value) };
    if (window.androidRequest) {
      product.barcode = document.getElementById("newBarcode").value.trim();
      if (product.barcode && !validBarcode(product.barcode)) {
        error.textContent = "Enter a valid barcode up to 80 characters.";
        return;
      }
    }
    if (!id) Object.assign(product, { stock: Number(stock.value), unitsSold: 0 });
    const selected = window.chosenProductPhoto?.() || "";
    const original = products().find((item) => item.id === id)?.photo || "";
    const changed = id ? window.androidRequest && selected !== original : !!selected;
    const result = await window.__shopSaveProduct(product, changed ? selected : undefined, id);
    if (signal.aborted) return;
    if (result.error) {
      error.textContent = result.error;
      return;
    }
    closeModal();
    showToast(
      result.warning || (id ? name + " updated." : name + " added."),
      result.warning ? "error" : "success",
    );
  } catch {
    if (!signal.aborted) error.textContent = "Could not save this product.";
  } finally {
    delete btn.dataset.saving;
    btn.disabled = false;
  }
}

const validBarcode = (value) => /^[0-9A-Za-z._+-]{1,80}$/.test(value);
async function scanBarcode(linking) {
  const signal = window.shopSignal;
  try {
    const code = await window.androidRequest("scan");
    if (signal.aborted) return;
    if (!validBarcode(code)) return showToast("Unsupported barcode.", "error");
    if (linking) {
      if (document.getElementById("modalBg").classList.contains("open"))
        document.getElementById("newBarcode").value = code;
      return;
    }
    const matches = products().filter((item) => item.barcode === code);
    if (matches.length === 1) {
      recordSale(matches[0].id);
    } else if (!matches.length) {
      if (confirm("Unlinked barcode. Add a new product? You can also link an existing item in Stock & Restock.")) {
        showPage("inventory");
        openModal();
        document.getElementById("newBarcode").value = code;
      }
    } else showToast("Several products share this barcode. Edit them in Stock & Restock.", "error");
  } catch (error) {
    if (!signal.aborted && error.message !== "cancelled")
      showToast("Could not scan. Check camera permission and try again.", "error");
  }
}
document.getElementById("scanBill").onclick = () => scanBarcode(false);
document.getElementById("scanProduct").onclick = () => scanBarcode(true);

// Counter billing
const saleField = (name) => document.getElementById("sale" + name);
const saleIsOpen = () => saleField("ModalBg").classList.contains("open");
const money = (paise) => "₹" + (paise / 100).toLocaleString("en-IN", { maximumFractionDigits: 2 });

function billItems() {
  const catalog = new Map(products().map((product) => [product.id, product]));
  return Array.from(saleCart, ([id, entry]) => ({ id, ...entry, product: catalog.get(id) }));
}

function billAmount(items) {
  return items.reduce((total, item) => total + (item.qty || 0) * Math.round((item.product?.price ?? 0) * 100), 0);
}

function updateCartSummary() {
  const items = billItems();
  document.getElementById("cartBar").hidden = !items.length;
  const units = items.reduce((total, item) => total + (item.qty || 0), 0);
  document.getElementById("cartSummary").textContent = `${units} units · ${money(billAmount(items))}`;
}

function recordSale(id) {
  if (savingSale) return;
  const product = products().find((item) => item.id === id);
  if (!product) return;
  const qty = (saleCart.get(id)?.qty || 0) + 1;
  if (qty > product.stock) {
    showToast(product.stock ? "All available units are already in the bill." : `${product.name} is out of stock.`, "error");
    return;
  }
  saleCart.set(id, { name: product.name, qty });
  updateCartSummary();
}

function openSaleModal() {
  if (!saleCart.size || savingSale) return;
  saleField("Error").textContent = "";
  renderBill();
  saleField("ModalBg").classList.add("open");
  saleField("Customer").focus();
}

function closeSaleModal(force = false) {
  if (savingSale && !force) return;
  saleField("ModalBg").classList.remove("open");
}

function renderBill() {
  const customer = saleField("Customer");
  const selected = customer.value;
  customer.replaceChildren(
    new Option("Walk-in customer", ""),
    ...(window.__getCustomers?.() ?? []).map((c) => new Option(c.phone ? `${c.name} · ${c.phone}` : c.name, c.id)),
  );
  if (selected && !Array.from(customer.options).some((option) => option.value === selected)) {
    customer.add(new Option("Customer unavailable", selected));
    customer.lastElementChild.disabled = true;
  }
  customer.value = selected;
  customer.disabled = savingSale;
  saleField("Lines").innerHTML = billItems().map(({ id, name, qty, product }) => `
    <div class="flex items-center justify-between gap-2 py-3">
      <div class="min-w-0 break-words text-sm">
        <strong>${escapeHtml(product?.name ?? name)}</strong>
        <div class="text-xs text-ink-secondary">${product ? `${money(Math.round(product.price * 100))} each · ${product.stock} in stock` : "Product unavailable"}</div>
      </div>
      <input class="w-16 rounded-lg border border-rule bg-paper p-2 text-sm" type="number" inputmode="numeric"
        min="1" step="1" max="${product?.stock ?? 0}" value="${Number.isFinite(qty) ? qty : ""}"
        aria-label="Quantity for ${escapeHtml(name)}" data-qty="${escapeHtml(id)}" ${savingSale ? "disabled" : ""}>
      <button type="button" class="p-1 text-xs font-semibold text-terracotta" data-remove="${escapeHtml(id)}"
        aria-label="Remove ${escapeHtml(name)} from bill" ${savingSale ? "disabled" : ""}>Remove</button>
    </div>`).join("");
  updateBillTotal();
}

function updateBillTotal() {
  const items = billItems();
  const amount = billAmount(items);
  const valid = items.length && items.every(({ product, qty }) =>
    product && Number.isSafeInteger(qty) && qty > 0 && qty <= product.stock,
  ) && Number.isSafeInteger(amount) && !saleField("Customer").selectedOptions[0]?.disabled;
  saleField("TotalPreview").textContent = valid ? money(amount) : "—";
  saleField("ConfirmBtn").disabled = !valid || savingSale;
  saleField("ConfirmBtn").textContent = savingSale ? "Saving…" : valid ? `Save sale · ${money(amount)}` : "Save sale";
}

saleField("Customer").addEventListener("change", updateBillTotal);
saleField("Lines").addEventListener("input", (event) => {
  const { qty } = event.target.dataset;
  if (!saleCart.has(qty) || savingSale) return;
  saleCart.get(qty).qty = event.target.valueAsNumber;
  updateBillTotal();
  updateCartSummary();
});
saleField("Lines").addEventListener("click", (event) => {
  const id = event.target.closest("[data-remove]")?.dataset.remove;
  if (!id || savingSale) return;
  saleCart.delete(id);
  updateCartSummary();
  if (saleCart.size) renderBill();
  else closeSaleModal();
});

async function confirmRecordSale() {
  if (saleField("ConfirmBtn").disabled || !saleIsOpen() || savingSale) return;
  const items = billItems();
  const customerId = saleField("Customer").value;
  const signal = window.shopSignal;
  savingSale = true;
  saleField("Error").textContent = "";
  renderBill();
  try {
    await window.__shopRecordSale(items.map(({ id, qty, product }) => ({ id, qty, price: product.price })), customerId);
    if (signal.aborted) return;
    saleCart.clear();
    saleField("Customer").value = "";
    closeSaleModal(true);
    updateCartSummary();
    showToast(`Sale saved · ${money(billAmount(items))}`);
  } catch (error) {
    if (!signal.aborted) {
      saleField("Error").textContent = error?.code
        ? "Could not save the bill. Check your connection and the Firebase database rules."
        : error.message;
    }
  } finally {
    if (!signal.aborted) {
      savingSale = false;
      if (saleIsOpen()) renderBill();
    }
  }
}

// Restock Modal
function openRestockModal(id) {
  const p = products().find((x) => x.id === id);
  if (!p) return;
  activeRestockProductId = id;
  document.getElementById("restockModalTitle").textContent = `Restock — ${p.name}`;
  document.getElementById("restockModalSubtitle").textContent = `Current shelf stock: ${p.stock} units`;
  document.getElementById("restockQtyInput").value = "10";
  document.getElementById("restockModalBg").classList.add("open");
  setTimeout(() => document.getElementById("restockQtyInput").focus(), 40);
}

function closeRestockModal() {
  activeRestockProductId = null;
  document.getElementById("restockModalBg").classList.remove("open");
}

async function confirmRestock() {
  const p = products().find((x) => x.id === activeRestockProductId);
  if (!p) return;
  const addQty = document.getElementById("restockQtyInput").valueAsNumber;
  if (!Number.isSafeInteger(addQty) || addQty < 1 || p.stock + addQty > 1e9) {
    showToast("Enter a valid quantity.", "error");
    return;
  }
  const btn = document.getElementById("restockConfirmBtn");
  btn.disabled = true;
  const signal = window.shopSignal;
  try {
    await window.__shopRestock(p, addQty);
    if (signal.aborted) return;
    closeRestockModal();
    showToast(`Added +${addQty} units to ${p.name}.`);
  } catch {
    if (!signal.aborted) showToast("Could not add stock.", "error");
  } finally {
    btn.disabled = false;
  }
}

// Delete Confirmation Modal
function openDeleteModal(id) {
  const p = products().find((x) => x.id === id);
  if (!p) return;
  activeDeleteProductId = id;
  document.getElementById("deleteModalText").textContent =
    `Remove "${p.name}" from your catalog? This action cannot be undone.`;
  document.getElementById("deleteModalBg").classList.add("open");
}

function closeDeleteModal() {
  activeDeleteProductId = null;
  document.getElementById("deleteModalBg").classList.remove("open");
}

async function confirmDeleteProduct() {
  if (!activeDeleteProductId) return;
  const p = products().find((x) => x.id === activeDeleteProductId);
  const btn = document.getElementById("deleteConfirmBtn");
  btn.disabled = true;
  const signal = window.shopSignal;
  try {
    await window.__shopDeleteProduct(activeDeleteProductId);
    if (signal.aborted) return;
    closeDeleteModal();
    if (p) showToast(`Removed ${p.name}.`);
  } catch {
    if (!signal.aborted) showToast("Could not remove the product.", "error");
  } finally {
    btn.disabled = false;
  }
}

function clearSearch(page) {
  const input = document.getElementById(page + "Search");
  input.value = "";
  filterTable(page);
  input.focus();
}
function filterTable(page) {
  const q = document
    .getElementById(page + "Search")
    .value.trim()
    .toLowerCase();
  document.getElementById(page + "Clear").classList.toggle("hidden", !q);
  const category = document.getElementById(page + "Category").value;
  let found = false;
  document.querySelectorAll("#" + page + " [data-product-name]").forEach((row) => {
    const matchesSearch = !q || row.dataset.productName.includes(q) || row.dataset.barcode.includes(q);
    const match = matchesSearch && (!category || row.dataset.category === category);
    row.hidden = !match;
    if (match) found = true;
  });
  document.getElementById(page + "Empty").classList.toggle("hidden", (!q && !category) || found);
}
function resetSearches() {
  for (const page of ["products", "inventory"]) {
    document.getElementById(page + "Search").value = "";
    document.getElementById(page + "Category").value = "";
    filterTable(page);
  }
}

const historyField = (name) => document.getElementById("history" + name);
let historyPage = 0;
let billsPage = 0;
let historyRange = "";
function renderHistory() {
  const days = dayKeys().reverse();
  const year = historyField("Year");
  const years = [...new Set(days.map((key) => key.slice(0, 4)))];
  const previous = year.value;
  year.replaceChildren(new Option("All years", ""), ...years.map((y) => new Option(y, y)));
  year.value = years.includes(previous) ? previous : "";
  let from = "",
    to = "";
  if (historyRange === "custom") {
    from = historyField("From").value;
    to = historyField("To").value;
  } else if (historyRange) {
    to = window.shopDate(historyRange === "yesterday" ? -1 : 0);
    from = historyRange === "month" ? to.slice(0, 8) + "01" : to;
  }
  const entries = days
    .filter((key) => (!from || key >= from) && (!to || key <= to))
    .map((key) => salesDaysObj()[key]);
  const units = entries.reduce((total, d) => total + d.units, 0);
  const amount = entries.reduce((total, d) => total + d.amount, 0);
  historyField("Summary").textContent =
    from && to && to < from
      ? "Choose an end date on or after the start date."
      : entries.length
        ? entries.length +
          " recorded day" +
          (entries.length === 1 ? "" : "s") +
          " · " +
          units.toLocaleString("en-IN") +
          " units · ₹" +
          amount.toLocaleString("en-IN")
        : "No sales recorded for these dates.";
  const pageSize = 15;
  const pages = Math.max(1, Math.ceil(entries.length / pageSize));
  historyPage = Math.max(0, Math.min(historyPage, pages - 1));
  historyField("Rows").innerHTML = entries
    .slice(historyPage * pageSize, (historyPage + 1) * pageSize)
    .map(
      (day) =>
        '<tr><td class="py-3 px-4">' +
        escapeHtml(day.date) +
        '</td><td class="text-center">' +
        day.units.toLocaleString("en-IN") +
        '</td><td class="text-right px-4 text-emerald-ink font-medium">₹' +
        day.amount.toLocaleString("en-IN") +
        "</td></tr>",
    )
    .join("");
  historyField("Page").textContent = historyPage + 1 + " / " + pages;
  historyField("Prev").disabled = historyPage === 0;
  historyField("Next").disabled = historyPage === pages - 1;
  renderCustomerBills(from, to);
}
function renderCustomerBills(from, to) {
  const bills = (window.__getBills?.() ?? [])
    .filter((bill) => (!from || bill.date >= from) && (!to || bill.date <= to))
    .sort((a, b) => b.createdAt - a.createdAt);
  const pageSize = 15;
  const pages = Math.max(1, Math.ceil(bills.length / pageSize));
  billsPage = Math.min(pages - 1, Math.max(0, billsPage));
  document.getElementById("customerBills").innerHTML = bills
    .slice(billsPage * pageSize, (billsPage + 1) * pageSize)
    .map((bill) => `
      <details class="py-2">
        <summary class="cursor-pointer py-1 font-semibold">${escapeHtml(bill.customerName)} · ${escapeHtml(bill.date)} · ${money(Math.round(bill.amount * 100))}</summary>
        <ul class="space-y-1 pl-4 pt-1 text-ink-secondary">
          ${Object.values(bill.lines).map((line) => `<li>${escapeHtml(line.name)} × ${line.qty} · ${money(line.qty * Math.round(line.price * 100))}</li>`).join("")}
        </ul>
      </details>`).join("") || '<p class="text-ink-secondary">No itemized bills for these dates.</p>';
  document.getElementById("billsPrev").disabled = billsPage === 0;
  document.getElementById("billsNext").disabled = billsPage === pages - 1;
  document.getElementById("billsPage").textContent = `${billsPage + 1} / ${pages}`;
}
document.getElementById("billsPrev").onclick = () => { billsPage--; renderHistory(); };
document.getElementById("billsNext").onclick = () => { billsPage++; renderHistory(); };

const shortcuts = document.querySelectorAll("[data-range]");
function selectRange(range) {
  historyRange = range;
  historyPage = 0;
  billsPage = 0;
  historyField("CustomFields").hidden = range !== "custom";
  shortcuts.forEach((button) => button.setAttribute("aria-pressed", String(button.dataset.range === range)));
  renderHistory();
}
for (const button of shortcuts) {
  button.onclick = () => {
    selectRange(button.dataset.range);
    if (button.dataset.range === "custom") historyField("From").focus();
  };
}
historyField("Year").onchange = (event) => {
  const year = event.target.value;
  historyField("From").value = year ? year + "-01-01" : "";
  historyField("To").value = year ? year + "-12-31" : "";
  selectRange("custom");
};
historyField("Reset").onclick = () => selectRange("");
for (const field of ["From", "To"]) {
  historyField(field).onchange = () => {
    historyField("Year").value = "";
    selectRange("custom");
  };
}
historyField("Prev").onclick = () => {
  historyPage--;
  renderHistory();
};
historyField("Next").onclick = () => {
  historyPage++;
  renderHistory();
};

function resetLedger() {
  closeModal();
  savingSale = false;
  saleCart.clear();
  saleField("Customer").replaceChildren();
  closeSaleModal(true);
  updateCartSummary();
  closeRestockModal();
  closeDeleteModal();
  document.getElementById("toastBox").replaceChildren();
  for (const id of ["newName", "newPrice", "newStock"]) document.getElementById(id).value = "";
  resetSearches();
  for (const field of ["Year", "From", "To"]) historyField(field).value = "";
  selectRange("");
  refreshCategoryFilters();
  restorePageFromUrl();
}
document.addEventListener("keydown", (event) => {
  if (event.key !== "Escape") return;
  closeModal();
  closeSaleModal();
  closeRestockModal();
  closeDeleteModal();
});

const compact = window.matchMedia("(max-width: 480px)");
function sizePlaceholders() {
  document.getElementById("chatInput").placeholder = compact.matches
    ? "Ask Sahayak…"
    : "Ask about your sales, stock, or restocking...";
}
compact.addEventListener("change", sizePlaceholders);
sizePlaceholders();
