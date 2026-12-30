export const AVATAR_PHOTO_SIZE = 192;
export const AVATAR_PHOTO_QUALITY = 0.82;
export const AVATAR_PHOTO_ERROR = "사진을 불러오지 못했어요. 다른 사진으로 다시 시도해 주세요.";

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(AVATAR_PHOTO_ERROR));
    img.src = url;
  });
}

/**
 * 선택한 사진 파일을 정사각형(192×192) JPEG 데이터 URL로 줄여서 돌려줍니다.
 */
export async function processAvatarFile(file: File): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const img = await loadImage(url);
    const w = img.naturalWidth;
    const h = img.naturalHeight;
    if (w <= 0 || h <= 0) throw new Error(AVATAR_PHOTO_ERROR);
    const size = Math.min(w, h);
    const sx = Math.floor((w - size) / 2);
    const sy = Math.floor((h - size) / 2);
    const canvas = document.createElement("canvas");
    canvas.width = AVATAR_PHOTO_SIZE;
    canvas.height = AVATAR_PHOTO_SIZE;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error(AVATAR_PHOTO_ERROR);
    ctx.drawImage(img, sx, sy, size, size, 0, 0, AVATAR_PHOTO_SIZE, AVATAR_PHOTO_SIZE);
    return canvas.toDataURL("image/jpeg", AVATAR_PHOTO_QUALITY);
  } catch {
    throw new Error(AVATAR_PHOTO_ERROR);
  } finally {
    URL.revokeObjectURL(url);
  }
}
