// Android injects this message channel only on the Ganvo site.
(() => {
  const bridge = window.GanvoAndroid;
  if (!bridge || window !== window.top) return;
  let sequence = 0;
  let pending;
  bridge.onmessage = ({ data }) => {
    const response = JSON.parse(data);
    if (!pending || response.id !== pending.id) return;
    const { resolve, reject, timer } = pending;
    pending = null;
    clearTimeout(timer);
    if (response.error) reject(new Error(response.error));
    else resolve(response.value);
  };
  window.androidRequest = (action) => new Promise((resolve, reject) => {
    if (pending) return reject(new Error("busy"));
    const id = ++sequence;
    const timer = setTimeout(() => {
      pending = null;
      reject(new Error("timeout"));
    }, 180000);
    pending = { id, timer, resolve, reject };
    try {
      bridge.postMessage(JSON.stringify({ id, action }));
    } catch (error) {
      pending = null;
      clearTimeout(timer);
      reject(error);
    }
  });
  for (const id of ["scanBill", "barcodeField", "cameraPhoto"]) document.getElementById(id).hidden = false;
  window.ganvoBack = () => {
    const dialog = document.querySelector("dialog[open]");
    if (dialog) dialog.close();
    else if (document.querySelector(".modal-backdrop.open"))
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    else if (!document.getElementById("gvOtpForm").classList.contains("hidden"))
      document.getElementById("changeNumber").click();
    else if (history.state?.mobileAuth || history.state?.ganvoDepth > 0) history.back();
    else return false;
    return true;
  };
})();
