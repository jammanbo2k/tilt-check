// 엑셀에 넣을 사진: 방향(EXIF) 보정 + 긴 변 960 px로 줄여 JPEG (파일이 커지지 않게)
import type { PreparedImage } from './export';

export async function prepareImage(blob: Blob, maxSide = 960): Promise<PreparedImage | null> {
  try {
    const bmp = await createImageBitmap(blob, { imageOrientation: 'from-image' } as ImageBitmapOptions);
    const sc = Math.min(1, maxSide / Math.max(bmp.width, bmp.height));
    const w = Math.max(1, Math.round(bmp.width * sc));
    const h = Math.max(1, Math.round(bmp.height * sc));
    const cv = document.createElement('canvas');
    cv.width = w; cv.height = h;
    const g = cv.getContext('2d')!;
    g.fillStyle = '#fff'; g.fillRect(0, 0, w, h);
    g.drawImage(bmp, 0, 0, w, h);
    bmp.close?.();
    const out: Blob = await new Promise((res, rej) => cv.toBlob((b) => (b ? res(b) : rej(new Error('toBlob'))), 'image/jpeg', 0.82));
    return { data: new Uint8Array(await out.arrayBuffer()), ext: 'jpeg', w, h };
  } catch {
    return null; // 읽을 수 없는 사진은 건너뜀 (사진 열의 장수에는 포함)
  }
}
