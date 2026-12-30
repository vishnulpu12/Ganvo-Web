# Ganvo Web · UI guide

Ganvo helps Indian shopkeepers bill a customer, check stock and track udhar. A shopkeeper at the counter should be able to read the total, see which product is selected and complete a sale with one hand.

**Scope** — The layout, colours and routes below describe Ganvo-Web at commit `29e9448`. The final section describes the free Quick Tips design from the Android reference. The web repository still contains Ganvo AI, paid chat and plan controls.

## Visual identity

Use the existing white shop awning and curved handle on a terracotta rounded square. Pair it with the bold Ganvo wordmark and a small uppercase **SHUBH HISAB** label. The inline SVG in `index.html` is the source for the mark.

| Role | Colour | Use |
| --- | --- | --- |
| Paper | `#FFF7ED` | Main page and input backgrounds |
| Surface | `#FFFFFF` | Cards, dialogs, header and navigation |
| Ink | `#431407` | Titles, totals and primary text |
| Secondary / muted | `#7C4A37` / `#8F6B5B` | Descriptions and supporting labels |
| Rule / subtle | `#F3DCC8` / `#FBEBDD` | Card outlines and row dividers |
| Terracotta / hover | `#C2410C` / `#9A3412` | Main actions, selected text and focus |
| Selected fill / border | `#FFEDD5` / `#FDBA74` | Active navigation and highlighted controls |
| Positive | `#15803D` on `#F0FDF4` | Successful saves, fast-moving stock |
| Attention | `#B45309` on `#FFFBEB` | Slow-moving stock and review prompts |
| Critical | `#B91C1C` on `#FEF2F2` | Low stock, errors and destructive actions |

### Type and spacing

- **Poppins** in weights 400, 500, 600 and 700 handles headings, labels, buttons and body text. Use 24px bold for page headings, 16–20px for card titles and 12–14px for supporting text.
- **JetBrains Mono** in weights 500 and 600 handles register figures, short uppercase labels and product initials. Right-align amount columns and use tabular numerals.
- Format rupees with Indian digit grouping, for example **₹1,24,500**. Use IST for sales periods. Show units separately from revenue.
- Use 8px corners on controls, 12px on cards, 1px warm borders and 12–24px internal spacing. Use the subtle hairline shadow for cards and the deeper sheet shadow for dialogs.
- Keep the 28px ruled-paper grid on the welcome screen. Use plain paper behind working screens so numbers stay easy to scan.

## Welcome and account setup

| Width | Content order |
| --- | --- |
| Below 768px | Logo left, **Log in** and **Sign up** right. Follow with the headline, short introduction and sample register. Selecting an action opens the corresponding form. Back returns to the sample. |
| 768px and wider | The left 52% shows the brand, headline and sample register. Centre the account card in the right column with a maximum width of 400px. |

The headline breaks after “Every rupee accounted.” The second line reads “Every shelf in control.” Label the example **Sample Daily Register** so visitors can distinguish it from their own sales.

Use one outlined phone field with a fixed +91 prefix. Keep **Send OTP** as the primary action. Show Google and email alternatives below it. After requesting a code, show the masked destination, six-digit field, verification button, resend state and change-number action. Keep errors near the relevant field.

For a new account, collect owner and shop details before showing the ledger. Offer district suggestions as the user types and allow a manually entered locality.

## Signed-in layout

| Viewport | Navigation and content |
| --- | --- |
| 320–639px | Bottom tabs for Home, Billing, Stock, Udhar and More. Stack product cards. At 480px and below, use compact spacing and place custom date fields on separate rows. |
| 640–1023px | Keep bottom navigation. Show two product cards per row and place category filters beside search when space permits. |
| 1024–1199px | Use the fixed 248px sidebar and 64px utility header. Keep the product card layout. |
| 1200px and wider | Use full billing and inventory tables. Centre the main content within 1360px. |

Reserve space for the bottom tabs and device safe area. On screens up to 500px tall, let the header scroll away. Keep the cart summary accessible. Constrain dialogs to the available height and allow vertical scrolling inside them.

## Pages and actions

| Page | Route | Main interaction |
| --- | --- | --- |
| Aaj Ka Hisab | `/` | Read today's figures, review recent sales and start billing. |
| Billing | `/billing` | Filter by category or search. Add several products, review quantities, choose a customer or walk-in and save one bill. |
| Sales Register | `/sales` | Choose Today, Yesterday, This month, Custom dates or All dates. Show Year, From and To only for Custom dates. Review daily totals and individual bills. |
| Stock & Restock | `/inventory` | Check demand and stock, add or edit a product, update price, restock or confirm removal. |
| Ganvo Sahayak | `/assistant` | Existing web screen for quick queries and chat. See the free design below. |
| Customers / Udhar | `/customers` | Find a customer, check their balance and record repayment. |
| Reports | `/reports` | Review summary figures and actionable stock observations. |
| Settings | `/settings` | View account details, edit shop information, set the low-stock threshold and sign out. |

Use the same destination for sidebar items, mobile tabs and dashboard shortcuts. More opens Sales history, Ganvo Sahayak, Reports and Settings. Browser Back and Forward restore visited sections. A refreshed URL should reopen the requested page after authentication.

### Product and checkout controls

- Billing and Stock each have a separate search field, a single clear button and an **All categories** option. Clear search when switching sections.
- Keep **Add to bill** on the billing card. Put product creation, price editing, deletion and restocking in Stock.
- Offer **Create new category** at the end of the category list. Reject duplicate names after trimming spaces and normalizing case.
- Offer **None** and **Upload photo**. Show product initials when a thumbnail is unavailable. Show camera and scanner actions only when the Android bridge supports them.
- Keep the cart count and total visible while shopping. Disable repeat submission while saving. Preserve the items after a failed save so the user can retry.

## Free Quick Tips · target design

Use the Android Quick Tips screen as the visual reference for the free web experience. Keep `/assistant` working for existing bookmarks. Label the entry **Quick Tips** with a lightbulb icon. Keep Reports and Settings reachable through More.

1. Start with a terracotta panel titled **Smart shop insights**. Explain that the figures come from the shop's own records.
2. Stack white cards with a small ochre label, a bold result, one supporting sentence and a full-width outlined action.
3. Calculate each result from the signed-in shop's records. Omit subscription prompts, paid chat, credit counters and checkout controls from this design.

| Card | Example result | Action |
| --- | --- | --- |
| Today's sales | ₹1,345 from 10 units | Open Billing |
| Daily comparison | Down ₹4,267 compared to yesterday | View Sales Register |
| Low stock | 3 products below the shop threshold | Open Stock |
| Pending udhar | ₹157 due from 1 customer | View Udhar |

The example comparison uses ₹5,612 yesterday and ₹1,345 today. When yesterday's records are unavailable, show “No sales recorded yesterday” and omit the percentage. Keep loading, missing data and a confirmed zero distinct.

## Review before release

- Check the signed-out welcome screen and all eight signed-in pages at 320px, 390px, 768px, 1024px and 1440px. Test landscape with the keyboard open.
- Check long shop names, large rupee totals and missing product images. Keep controls readable without horizontal page scrolling.
- Use visible focus rings, labelled form fields, text beside status colours and accessible names for icon buttons. Aim for 44px touch targets.
- Verify form errors, empty lists, failed saves, browser Back and a direct refresh on each route. Respect reduced-motion preferences.

## Source map

| File | Responsibility |
| --- | --- |
| [index.html](index.html) | Brand SVG, page structure, forms and dialogs |
| [tailwind.config.cjs](tailwind.config.cjs) | Palette, fonts and shadows |
| [web/styles.css](web/styles.css) | Responsive layout, tables, focus and motion |
| [web/ledger.js](web/ledger.js) | Routes, cart, inventory, charts and sales history |
| [web/app.js](web/app.js) | Authentication, onboarding and shop data |
| [web/assistant.js](web/assistant.js) | Current assistant and plan UI |
| [web/android.js](web/android.js) | Android integration and Back behaviour |
| [test/browser.py](test/browser.py) | Browser checks with simulated services |
