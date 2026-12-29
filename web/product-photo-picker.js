import { productPhotoUrl, suggestProductPhotos } from "./product-photo-matching.js";

const byId = (id) => document.getElementById(id);
const nameInput = byId("newName");
const choices = byId("photoChoices");
const message = byId("photoMessage");
const upload = byId("productPhotoUpload");
const preview = byId("photoPreview");
const save = byId("addProdSubmitBtn");
let photo = "";
let revision = 0;
let pending = false;
let catalog;

window.resetProductPhotos = () => {
  revision++;
  pending = false;
  upload.value = "";
  choices.replaceChildren();
  selectPhoto("");
};

function selectPhoto(value) {
  photo = value;
  preview.hidden = !value;
  preview.src = productPhotoUrl(value) || "data:,";
  byId("photoNone").setAttribute("aria-pressed", String(!value));
  for (const button of choices.querySelectorAll("button")) {
    button.setAttribute("aria-pressed", String(button.dataset.photo === value));
  }
  save.disabled = pending || save.dataset.saving === "true";
}
window.chosenProductPhoto = () => photo;
window.productPhotoUrl = productPhotoUrl;

async function suggest() {
  const name = nameInput.value.trim();
  const current = ++revision;
  choices.replaceChildren();
  pending = false;
  if (!photo.startsWith("data:")) selectPhoto("");
  else selectPhoto(photo);
  message.textContent = name ? "Looking for photos…" : "Enter a product name to see suggestions.";
  if (!name) return;
  catalog ??= fetch("./verified-product-packs.json")
    .then((response) => {
      if (!response.ok) throw new Error("Catalog unavailable");
      return response.json();
    })
    .catch(() => {
      catalog = null;
      return [];
    });
  const photos = suggestProductPhotos(name, await catalog);
  if (current !== revision) return;
  message.textContent = photos.length
    ? "Choose a photo, or keep None."
    : "No matching photo. Upload one or choose None.";
  photos.forEach((value, i) => {
    const button = document.createElement("button");
    button.type = "button";
    button.dataset.photo = value;
    button.setAttribute("aria-label", "Suggested photo " + (i + 1));
    const image = document.createElement("img");
    image.src = productPhotoUrl(value);
    image.alt = "";
    image.onerror = () => {
      button.remove();
      if (photo === value) selectPhoto("");
      if (!choices.childElementCount) message.textContent = "Photos unavailable. Upload one or choose None.";
    };
    button.append(image);
    button.onclick = () => selectPhoto(value);
    choices.append(button);
  });
  selectPhoto(photo);
}
nameInput.addEventListener("input", suggest);
byId("photoNone").onclick = () => {
  revision++;
  pending = false;
  upload.value = "";
  selectPhoto("");
  if (!choices.childElementCount) suggest();
};
byId("pickProductPhoto").onclick = () => upload.click();

upload.onchange = async () => {
  const file = upload.files[0];
  upload.value = "";
  if (!file) return;
  const current = ++revision;
  pending = true;
  save.disabled = true;
  message.textContent = "Preparing thumbnail…";
  const url = URL.createObjectURL(file);
  try {
    if (!/^image\/(jpeg|png|webp|gif|avif|heic|heif)$/.test(file.type) || file.size > 15 * 1024 * 1024) {
      throw new Error("Unsupported photo");
    }
    const image = new Image();
    image.src = url;
    await image.decode();
    if (current !== revision) return;
    const canvas = document.createElement("canvas");
    const side = Math.max(image.naturalWidth, image.naturalHeight);
    const scale = Math.min(1, 160 / side);
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    const context = canvas.getContext("2d");
    context.fillStyle = "white";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    let thumbnail = "";
    for (const quality of [0.8, 0.65, 0.45, 0.25]) {
      thumbnail = canvas.toDataURL("image/jpeg", quality);
      if (productPhotoUrl(thumbnail)) break;
    }
    if (!productPhotoUrl(thumbnail)) throw new Error("Photo too large");
    selectPhoto(thumbnail);
    message.textContent = "Uploaded photo selected.";
  } catch {
    if (current === revision)
      message.textContent = "Could not open that photo. Try a JPG, PNG or WebP under 15 MB.";
  } finally {
    URL.revokeObjectURL(url);
    if (current === revision) {
      pending = false;
      selectPhoto(photo);
    }
  }
};
