/**
 * Product photos shipped with the site (public/product-photos/{ID}.webp).
 * Added Dec 30 from the owner's Drive folders, because these products had no
 * photo yet, or their old photo was replaced with a cleaner one on white.
 * When a product's database row already points at these files, nothing changes.
 */
const DIR = '/product-photos/';

/** Products whose photos are only here (none in the database yet). */
const ADDED: Record<string, string[]> = {
  NB50: ['NB50'],
  FA007: ['FA007'], FA008: ['FA008'], FA009: ['FA009'], FA010: ['FA010', 'FA010-box'],
  FU001: ['FU001'], FU015: ['FU015'], FU016: ['FU016'],
  FU017: ['FU017'], FU018: ['FU018'], FU019: ['FU019'], FU020: ['FU020'],
};
for (let i = 1; i <= 18; i += 1) {
  const id = `FK${String(i).padStart(3, '0')}`;
  ADDED[id] = [id];
}

/** Products whose main photo was replaced (old main photo dropped, extra photos kept). */
const REPLACED_MAIN = ['FS052', 'FS053', 'FS054', 'FS055', 'FS064', 'FS070', 'FS071', 'FS072', 'FS093'];

const isOldMain = (url: string, id: string) =>
  new RegExp(`/${id}/${id}\\.(webp|jpe?g|png|avif)(\\?|$)`, 'i').test(url);

export function applyProductPhotoOverrides(productId: string, images: string[]): string[] {
  const id = String(productId || '').trim().toUpperCase();
  if (!id) return images;
  if (REPLACED_MAIN.includes(id)) {
    const main = `${DIR}${id}.webp`;
    return Array.from(new Set([main, ...images.filter((u) => !isOldMain(u, id))]));
  }
  const added = ADDED[id];
  if (added && images.length === 0) return added.map((name) => `${DIR}${name}.webp`);
  return images;
}
