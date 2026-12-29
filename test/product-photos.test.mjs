import test from "node:test";
import assert from "node:assert/strict";
import { productPhotoUrl, suggestProductPhotos } from "../web/product-photo-matching.js";

const packs = [
  { aliases: ["Parle-G", "Parla G"], mrpPaise: 500, photos: ["verified-small.webp"] },
  { aliases: ["Parle-G", "Parla G"], mrpPaise: 1000, photos: ["verified-large.webp"] },
];

test("generic names and aliases return relevant alternatives", () => {
  assert.deepEqual(suggestProductPhotos("DOODH", packs), ["milk-1.webp", "milk-2.webp", "milk-3.webp"]);
  assert.equal(suggestProductPhotos("दही", packs).length, 3);
  assert.deepEqual(suggestProductPhotos("Amul Milk", packs), []);
});

test("priced packs require matching brand and MRP and an unambiguous catalog entry", () => {
  assert.deepEqual(suggestProductPhotos("parla g - 5 rupee wala", packs), ["verified-small.webp"]);
  assert.deepEqual(suggestProductPhotos("Parle-G ₹10", packs), ["verified-large.webp"]);
  assert.deepEqual(suggestProductPhotos("Parle-G ₹5", [packs[1]]), []);
  assert.deepEqual(suggestProductPhotos("Parle-G ₹5", [packs[0], { ...packs[0], photos: ["other.webp"] }]), []);
});

test("only bundled images and bounded JPEG thumbnails can be rendered", () => {
  assert.equal(productPhotoUrl("milk-1.webp"), "./product-photos/milk-1.webp");
  assert.equal(productPhotoUrl("data:image/jpeg;base64,YQ=="), "data:image/jpeg;base64,YQ==");
  for (const value of [
    "../milk.webp",
    "https://example.test/item.webp",
    'a" onclick="x.webp',
    "data:image/svg+xml;base64,YQ==",
  ]) {
    assert.equal(productPhotoUrl(value), "");
  }
});
