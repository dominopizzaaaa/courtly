import { api } from '@/lib/api';
import type { ClubImage } from '@/lib/contract';

/** The API takes at most 600 KB. Staying under it also keeps club pages quick. */
const MAX_BYTES = 590_000;
const longestSide: Record<ClubImage['kind'], number> = { LOGO: 512, COVER: 1920, GALLERY: 1600, COACH: 800 };

const toBlob = (canvas: HTMLCanvasElement, type: string, quality?: number) => new Promise<Blob | null>(resolve => canvas.toBlob(resolve, type, quality));

/** Make a photo from any phone small enough, as WebP where the browser can. */
export async function shrinkImage(file: Blob, kind: ClubImage['kind']): Promise<Blob> {
  let picture: ImageBitmap;
  try { picture = await createImageBitmap(file, { imageOrientation: 'from-image' }); }
  catch { throw new Error('Your browser can’t open that file. Please choose a JPG, PNG or WebP picture.'); }
  try {
    for (let side = longestSide[kind]; side >= 200; side = Math.round(side * 0.75)) {
      const scale = Math.min(1, side / Math.max(picture.width, picture.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(picture.width * scale)); canvas.height = Math.max(1, Math.round(picture.height * scale));
      const context = canvas.getContext('2d')!;
      context.drawImage(picture, 0, 0, canvas.width, canvas.height);
      for (const quality of [0.86, 0.75, 0.6]) {
        const webp = await toBlob(canvas, 'image/webp', quality);
        // Safari answers with a PNG when it cannot make WebP.
        if (webp?.type === 'image/webp') { if (webp.size <= MAX_BYTES) return webp; continue; }
        // A logo may be see-through, which a JPG cannot keep.
        if (kind === 'LOGO' && webp && webp.size <= MAX_BYTES) return webp;
        context.globalCompositeOperation = 'destination-over'; context.fillStyle = '#fff'; context.fillRect(0, 0, canvas.width, canvas.height);
        const jpeg = await toBlob(canvas, 'image/jpeg', quality);
        if (jpeg && jpeg.size <= MAX_BYTES) return jpeg;
      }
    }
  } finally { picture.close(); }
  throw new Error('That picture could not be made small enough. Please choose another one.');
}

export async function uploadImage(slug: string, file: Blob, target: { kind: ClubImage['kind']; memberId?: string; alt?: string }) {
  const body = await shrinkImage(file, target.kind);
  return api<ClubImage>(`/clubs/${slug}/manage/images?${new URLSearchParams(Object.entries(target).filter((entry): entry is [string, string] => Boolean(entry[1])))}`, { method: 'POST', body, headers: { 'Content-Type': body.type } });
}
