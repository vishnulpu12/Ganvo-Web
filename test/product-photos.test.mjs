import test from "node:test";
import assert from "node:assert/strict";
import { productPhotoUrl } from "../web/product-photo-matching.js";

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
