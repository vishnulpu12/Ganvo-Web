import { productPhotoUrl } from "./product-photo-matching.js";

const byId = (id) => document.getElementById(id);
const message = byId("photoMessage");
const upload = byId("productPhotoUpload");
const preview = byId("photoPreview");
const save = byId("addProdSubmitBtn");
let photo = "";
let revision = 0;
let pending = false;

window.resetProductPhotos = (saved = "") => {
  revision++;
  pending = false;
  upload.value = "";
  message.textContent = "Upload a photo of your product, or leave it blank.";
  selectPhoto(saved || "");
};

function selectPhoto(value) {
  photo = value;
  preview.hidden = !value;
  preview.src = productPhotoUrl(value) || "data:,";
  byId("photoNone").setAttribute("aria-pressed", String(!value));
  save.disabled = pending || save.dataset.saving === "true";
}
window.chosenProductPhoto = () => photo;
window.productPhotoUrl = productPhotoUrl;

byId("photoNone").onclick = () => window.resetProductPhotos();
byId("cameraPhoto").onclick = async () => {
  const current = ++revision;
  pending = true;
  save.disabled = true;
  try {
    const captured = await window.androidRequest("camera");
    if (current !== revision) return;
    if (!productPhotoUrl(captured)) throw new Error("invalid");
    selectPhoto(captured);
    message.textContent = "Camera photo selected.";
  } catch (error) {
    if (current === revision && error.message !== "cancelled")
      message.textContent = "Check camera permission or upload a photo.";
  } finally {
    if (current === revision) {
      pending = false;
      selectPhoto(photo);
    }
  }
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
