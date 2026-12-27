import { copyFile, mkdir } from "node:fs/promises";

await mkdir("public/fonts", { recursive: true });
await copyFile("index.html", "public/index.html");
for (const script of ["app.js", "ledger.js", "assistant.js"]) {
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
