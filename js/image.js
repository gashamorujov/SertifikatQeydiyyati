// Şəkil hazırlığı: EXIF istiqaməti, kiçiltmə (yükləmə və analiz sürəti üçün).
async function bitmapOf(file) {
  if (window.createImageBitmap) {
    try { return await createImageBitmap(file, { imageOrientation: "from-image" }); } catch { /* köhnə brauzer */ }
  }
  const url = URL.createObjectURL(file);
  try {
    return await new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error("Fayl şəkil kimi oxunmadı."));
      img.src = url;
    });
  } finally { setTimeout(() => URL.revokeObjectURL(url), 5000); }
}

export async function fileToCanvas(file, maxSide) {
  const bmp = await bitmapOf(file);
  const w0 = bmp.width || bmp.naturalWidth, h0 = bmp.height || bmp.naturalHeight;
  const sc = Math.min(1, maxSide / Math.max(w0, h0));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(w0 * sc));
  canvas.height = Math.max(1, Math.round(h0 * sc));
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height);
  bmp.close?.();
  return canvas;
}

export async function fileToDataUrl(file, maxSide, quality = 0.85) {
  const canvas = await fileToCanvas(file, maxSide);
  return canvas.toDataURL("image/jpeg", quality);
}
