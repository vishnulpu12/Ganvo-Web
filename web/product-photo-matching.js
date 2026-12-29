const genericPhotos = {
  milk: { aliases: ["milk", "doodh", "dudh", "दूध"], count: 3 },
  atta: { aliases: ["atta", "aata", "wheat flour", "आटा"], count: 3 },
  dahi: { aliases: ["dahi", "curd", "plain yogurt", "दही"], count: 3 },
  rice: { aliases: ["rice", "chawal", "चावल"], count: 3 },
  biscuits: { aliases: ["biscuits", "biscuit", "बिस्कुट"], count: 3 },
  oil: { aliases: ["cooking oil", "edible oil"], count: 1 },
};

const normalize = (name) =>
  name
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}.]+/gu, " ")
    .trim();

export function suggestProductPhotos(name, verifiedPacks) {
  const mrp = name.match(
    /(?:₹|\brs\.?\s*)(\d+(?:\.\d{1,2})?)\b|\b(\d+(?:\.\d{1,2})?)\s*(?:rupees?|rs\.?)(?:\b|$)/i,
  );
  const product = mrp ? name.slice(0, mrp.index) : name;
  const key = normalize(product);
  if (mrp) {
    const paise = Math.round(Number(mrp[1] ?? mrp[2]) * 100);
    const matches = verifiedPacks.filter(
      (pack) => pack.mrpPaise === paise && pack.aliases.some((alias) => normalize(alias) === key),
    );
    // The same MRP can identify multiple packs. Require an unambiguous listing.
    return matches.length === 1 ? matches[0].photos.filter(isCatalogPhoto).slice(0, 3) : [];
  }
  for (const [id, group] of Object.entries(genericPhotos)) {
    if (group.aliases.includes(key)) {
      return Array.from({ length: group.count }, (_, i) => id + "-" + (i + 1) + ".webp");
    }
  }
  return [];
}

export function isCatalogPhoto(value) {
  return typeof value === "string" && /^[a-z0-9][a-z0-9-]{0,63}\.webp$/.test(value);
}
export function productPhotoUrl(value) {
  if (isCatalogPhoto(value)) return "./product-photos/" + value;
  if (
    typeof value === "string" &&
    value.length <= 16384 &&
    /^data:image\/jpeg;base64,[A-Za-z0-9+/]+=*$/.test(value)
  )
    return value;
  return "";
}
