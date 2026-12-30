import { copyFile, cp, mkdir, readFile, writeFile } from "node:fs/promises";

await mkdir("public/fonts", { recursive: true });
const siteKey = process.env.GANVO_RECAPTCHA_V3_SITE_KEY?.trim();
let html = await readFile("index.html", "utf8");
if (siteKey) {
  if (!/^[A-Za-z0-9_-]+$/.test(siteKey)) throw new Error("Invalid reCAPTCHA site key");
  html = html.replace("</head>", `<meta name="ganvo-app-check" content="${siteKey}"></head>`);
}
await writeFile("public/index.html", html);
await copyFile("web/_headers", "public/_headers");
await copyFile("web/google.svg", "public/google.svg");
for (const script of [
  "app.js",
  "android.js",
  "ledger.js",
  "assistant.js",
  "product-photo-picker.js",
  "product-photo-matching.js",
]) {
  await copyFile("web/" + script, "public/" + script);
}
for (const [family, weights] of Object.entries({
  poppins: [400, 500, 600, 700],
  "jetbrains-mono": [500, 600],
})) {
  const source = "node_modules/@fontsource/" + family;
  for (const weight of weights) {
    const file = family + "-latin-" + weight + "-normal.woff2";
    await copyFile(source + "/files/" + file, "public/fonts/" + file);
  }
  await copyFile(source + "/LICENSE", "public/fonts/" + family + "-LICENSE.txt");
}
await copyFile("node_modules/chart.js/dist/chart.umd.min.js", "public/chart.umd.min.js");
await copyFile("node_modules/chart.js/LICENSE.md", "public/chart-LICENSE.txt");

// Adapt TheMapsDaily's CC BY 4.0 data to a compact list of current districts.
const dir = "node_modules/india-regions/src/india_regions/data/";
const { states } = JSON.parse(await readFile(dir + "states.json", "utf8"));
const { periods } = JSON.parse(await readFile(dir + "districts.json", "utf8"));
const stateNames = new Map(states.map((state) => [state.id, state.name]));
const districts = periods
  .filter((row) => !row.last_year && ["official", "census"].includes(row.status))
  .map((row) => row.name + ", " + stateNames.get(row.state))
  .sort((a, b) => a.localeCompare(b, "en-IN"));
if (districts.some((name) => name.includes("undefined")) || districts.length < 750)
  throw new Error("Incomplete district data");
await writeFile("public/districts.json", JSON.stringify(districts));
await copyFile("node_modules/india-regions/DATA_LICENSE.md", "public/districts-LICENSE.md");

await copyFile("server/plans.mjs", "public/plans.js");

await cp("web/product-photos", "public/product-photos", { recursive: true });
