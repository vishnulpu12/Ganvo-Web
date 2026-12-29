function isCatalogPhoto(value) {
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
