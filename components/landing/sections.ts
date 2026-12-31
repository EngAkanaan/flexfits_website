// What kind of first-page section a homepage_section_settings row is, and which products it shows.
import type { HomepageSectionSetting, Product } from '../../types';

export type SectionKind = 'hero' | 'rail' | 'threeD' | 'grid' | 'banner' | 'products' | 'brands' | 'unknown';

/** Kinds the admin can add, with a short plain description. */
export const SECTION_KINDS: { kind: SectionKind; key: string; label: string; about: string }[] = [
  { kind: 'hero', key: 'landing_hero', label: 'Floating shoes', about: 'Big name beside cut-out shoes that slide along' },
  { kind: 'rail', key: 'landing_rail', label: 'Clothes on a rail', about: 'Clothes hanging on hangers, side by side' },
  { kind: 'products', key: 'landing_products', label: 'Product row', about: 'A row of products from a tag, a category, new in, best sellers or on sale' },
  { kind: 'grid', key: 'landing_grid', label: 'Shop grid', about: 'Every product in a grid with category buttons' },
  { kind: 'threeD', key: 'landing_3d', label: '3D store band', about: 'A black band that opens the 3D store' },
  { kind: 'banner', key: 'landing_banner', label: 'Banner slideshow', about: 'Your banner pictures from "Hero Banner Slideshow"' },
  { kind: 'brands', key: 'landing_brands', label: 'Brands', about: 'Buttons for each brand in stock' },
];

export function sectionKind(s: Pick<HomepageSectionSetting, 'sectionKey'>): SectionKind {
  const k = String(s.sectionKey || '');
  if (k.startsWith('landing_hero')) return 'hero';
  if (k.startsWith('landing_rail')) return 'rail';
  if (k.startsWith('landing_3d')) return 'threeD';
  if (k.startsWith('landing_grid')) return 'grid';
  if (k.startsWith('landing_banner')) return 'banner';
  if (k.startsWith('landing_brands') || k === 'brand_highlights') return 'brands';
  if (k.startsWith('landing_products') || k.startsWith('tag-') || ['featured_products', 'new_arrivals', 'best_sellers', 'sale_collection'].includes(k)) return 'products';
  return 'unknown';
}

export const CATEGORY_OPTIONS = ['Shoes', 'Tops', 'Pants', 'Accessories', 'Underwear', 'Socks'];
export const GRID_FILTERS = ['Shoes', 'Clothes', 'Accessories', 'Underwear', 'Socks'];
export const SOURCE_OPTIONS: { value: string; label: string }[] = [
  { value: 'newest', label: 'Newest first' },
  { value: 'sale', label: 'On sale' },
  { value: 'best', label: 'Best sellers' },
  { value: 'category', label: 'One or more categories' },
  { value: 'tag', label: 'Tags' },
];

const newest = (a: Product, b: Product) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')) || String(b.Product_ID).localeCompare(String(a.Product_ID));
const inCats = (p: Product, cats: string[]) => cats.some((c) => String(p.category || '').toLowerCase() === c.toLowerCase());

/** The tags a section is made of: settings.tagIds, plus the older single tag_id. */
export function sectionTagIds(s: Pick<HomepageSectionSetting, 'tagId' | 'settings'>): string[] {
  const list = Array.isArray(s.settings?.tagIds) ? s.settings!.tagIds.map((t: unknown) => String(t || '').trim()) : [];
  if (s.tagId) list.push(String(s.tagId));
  return Array.from(new Set(list.filter(Boolean)));
}

/** True when a product belongs to a tag section: it has any of the tags, or all of them when the section says so. */
export function productMatchesTags(p: Product, tagIds: string[], match: 'any' | 'all' = 'any'): boolean {
  const own = new Set(Array.isArray(p.tagIds) ? p.tagIds : []);
  if (tagIds.length === 0) return false;
  return match === 'all' ? tagIds.every((t) => own.has(t)) : tagIds.some((t) => own.has(t));
}

/** Which source a section uses: its settings first, then the old built-in keys and tag sections. */
export function sectionSource(s: HomepageSectionSetting): string {
  const set = s.settings || {};
  if (set.source) return String(set.source);
  if (sectionTagIds(s).length) return 'tag';
  if (s.sectionKey === 'new_arrivals') return 'newest';
  if (s.sectionKey === 'best_sellers') return 'best';
  if (s.sectionKey === 'sale_collection') return 'sale';
  return 'newest';
}

/** Products a section shows, from products the shopper can see and buy. */
export function pickProducts(s: HomepageSectionSetting, products: Product[], fallbackCats: string[] = []): Product[] {
  const set = s.settings || {};
  const cats: string[] = Array.isArray(set.categories) && set.categories.length ? set.categories : fallbackCats;
  let list = [...products];
  const src = sectionSource(s);
  if (src === 'tag') list = list.filter((p) => productMatchesTags(p, sectionTagIds(s), set.tagMatch === 'all' ? 'all' : 'any'));
  else if (cats.length && (src === 'category' || fallbackCats.length)) list = list.filter((p) => inCats(p, cats));
  if (src === 'sale') list = list.filter((p) => p.onSale && p.originalPrice && p.originalPrice > p.price);
  if (src === 'best') list = list.filter((p) => Number(p.sold || 0) > 0).sort((a, b) => Number(b.sold || 0) - Number(a.sold || 0));
  else list.sort(newest);
  const count = Math.max(1, Math.min(60, Number(set.count) || 16));
  return list.slice(0, count);
}

/** The first page as it looks before anything is set up. */
export const DEFAULT_LANDING: HomepageSectionSetting[] = [
  { id: 'd-hero', sectionKey: 'landing_hero', title: 'Fresh on the wall', isVisible: true, sortOrder: 0, settings: { source: 'newest', count: 7 } },
  { id: 'd-rail', sectionKey: 'landing_rail', title: 'Hanging now', subtitle: 'Clothes', isVisible: true, sortOrder: 1, settings: { categories: ['Tops', 'Pants'], count: 16 } },
  { id: 'd-3d', sectionKey: 'landing_3d', title: 'Walk through the FLEX store in 3D', subtitle: 'Shoes by size on the walls, clothes on the rails, and a basket in your hand.', isVisible: true, sortOrder: 2, settings: {} },
  { id: 'd-grid', sectionKey: 'landing_grid', title: 'Shop FLEX', subtitle: 'Everything in store', isVisible: true, sortOrder: 3, settings: { filters: GRID_FILTERS } },
];
