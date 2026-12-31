import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, ChevronLeft, ChevronRight, ShoppingBag, X, Box } from 'lucide-react';
import type { CartItem, HomepageSectionSetting, Product } from '../../types';
import { DEFAULT_LANDING, GRID_FILTERS, pickProducts, sectionKind, sectionSource, sectionTagIds } from './sections';
import { getCutout, useCutout } from './useCutout';

/* FLEX first page (Dec 30 idea from Boss): a clean white page. Big product name on one side,
   cut-out shoes floating in a diagonal line that slide along, a quick view with colors, sizes and
   Add to bag, a row of clothes hanging on a rail, then a simple grid of the shop. */

interface LandingPageProps {
  products: Product[];
  cart: CartItem[];
  availableSizes: (product: Product) => string[];
  addToCart: (product: Product, size: string, quantity?: number) => Promise<boolean>;
  onOpenBag: () => void;
  onOpenProduct: (product: Product) => void;
  onOpen3D: () => void;
  onShop: (category?: string) => void;
  /** Sections set in Admin > Edit Theme, in order. Empty or missing: the standard first page. */
  sections?: HomepageSectionSetting[] | null;
  /** Draws the banner slideshow section (the store's own component). */
  renderBanner?: () => React.ReactNode;
  onShopBrand?: (brand: string) => void;
  /** Opens the shop showing only a tag section's items. */
  onShopSection?: (section: { title: string; tagIds: string[]; match: 'any' | 'all' }) => void;
}

const COLORS: Record<string, string> = {
  black: '#1d1d1f', white: '#f4f4f1', 'navy blue': '#202b4e', navy: '#202b4e', grey: '#8b8e93', gray: '#8b8e93', blue: '#2f5fb3',
  beige: '#d8c6a6', 'baby blue': '#9ccbe8', red: '#c8302b', pink: '#ef90b1', brown: '#6b4a33', green: '#2f8a4a',
  'army green': '#5b6436', orange: '#ef7a2a', 'dark grey': '#4a4c51', purple: '#6b4aa0', yellow: '#f0c732',
  burgundy: '#6e1f2c', turquoise: '#2fb5b0', 'olive green': '#6b6b2f', 'light grey': '#c9cbce', cream: '#efe6d2', gold: '#c9a646', silver: '#c0c3c7',
};
const money = (n: number) => '$' + (Math.round(n * 100) / 100).toLocaleString('en-US');
const photoOf = (p: Product) => p.image || (Array.isArray(p.images) ? p.images[0] : undefined) || '';
const hasPhoto = (p: Product) => /^(https?:\/\/|\/)/.test(photoOf(p)) && !/flex-logo/i.test(photoOf(p));
const colorsOf = (p: Product) => (Array.isArray(p.colors) && p.colors.length ? p.colors : String(p.color || '').split(','))
  .map((c) => String(c).trim().toLowerCase()).filter(Boolean);
const titleOf = (p: Product) => String(p.productName || p.name || '').trim();
const cat = (p: Product) => String(p.category || '').toLowerCase();
const isShoe = (p: Product) => cat(p) === 'shoes';
const isCloth = (p: Product) => ['tops', 'pants', 'pyjamas', 'pajamas', 'clothes'].includes(cat(p));
const newest = (a: Product, b: Product) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')) || String(b.Product_ID).localeCompare(String(a.Product_ID));
const reduceMotion = () => typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

/* ---------- a photo that becomes a cut-out when it can ---------- */
function CutPhoto({ p, kind, size = 'small', className = '', imgClass = '', shadow = true }: {
  p: Product; kind: 'shoe' | 'pack'; size?: 'large' | 'small'; className?: string; imgClass?: string; shadow?: boolean;
}) {
  const src = photoOf(p);
  const cut = useCutout(src, kind, p.Product_ID, String(p.type || ''), size);
  const label = `${p.brandName || ''} ${titleOf(p)}`.trim();
  return (
    <div className={`relative flex items-center justify-center ${className}`}>
      {cut ? (
        <img src={cut.url} alt={label} draggable={false}
          className={`max-w-full max-h-full object-contain select-none ${shadow ? 'drop-shadow-[0_18px_18px_rgba(0,0,0,0.16)]' : ''} ${imgClass}`} />
      ) : cut === null ? (
        // could not be cut out: the photo itself, blended into the white page
        <img src={src} alt={label} draggable={false} loading="lazy" className={`max-w-full max-h-full object-contain mix-blend-multiply select-none ${imgClass}`} />
      ) : (
        <div className="w-2/3 h-1/2 rounded-full bg-gray-100 animate-pulse" aria-hidden />
      )}
    </div>
  );
}

/* ---------- quick view ---------- */
function QuickView({ p, sizes, onClose, addToCart, onOpenProduct, onOpenBag, bagCount }: {
  p: Product; sizes: string[]; onClose: () => void; bagCount: number;
  addToCart: LandingPageProps['addToCart']; onOpenProduct: (p: Product) => void; onOpenBag: () => void;
}) {
  const [size, setSize] = useState<string>(sizes.length === 1 ? sizes[0] : '');
  const [state, setState] = useState<'idle' | 'busy' | 'added' | 'pick'>('idle');
  const colors = colorsOf(p);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow; document.body.style.overflow = 'hidden';
    return () => { window.removeEventListener('keydown', onKey); document.body.style.overflow = prev; };
  }, [onClose]);
  const add = async () => {
    if (!size) { setState('pick'); return; }
    setState('busy');
    const ok = await addToCart(p, size, 1);
    setState(ok ? 'added' : 'idle');
  };
  const onSale = p.onSale && p.originalPrice && p.originalPrice > p.price;
  return (
    <div className="fixed inset-0 z-[80] bg-white overflow-y-auto flex-landing-fade" role="dialog" aria-modal="true" aria-label={`${p.brandName} ${titleOf(p)}`}>
      <button onClick={onClose} aria-label="Close" className="fixed top-4 right-4 z-10 w-11 h-11 rounded-full bg-white/90 border border-gray-200 grid place-items-center shadow-sm">
        <X size={20} />
      </button>
      <div className="min-h-full max-w-6xl mx-auto px-5 md:px-10 py-16 md:py-0 grid md:grid-cols-[1.25fr_1fr] gap-6 md:gap-12 items-center">
        <div className="relative h-[42vh] md:h-[78vh]">
          <div className="absolute inset-0 flex-landing-float">
            <CutPhoto p={p} kind={isShoe(p) ? 'shoe' : 'pack'} size="large" className="w-full h-full" imgClass="w-[92%] md:w-[88%]" />
          </div>
          <div className="absolute left-1/2 -translate-x-1/2 bottom-[10%] md:bottom-[26%] w-1/2 h-5 rounded-[50%] bg-black/10 blur-md flex-landing-shadow" aria-hidden />
        </div>
        <div className="pb-10 md:pb-0">
          <p className="text-xs font-extrabold uppercase tracking-[0.25em] text-orange-600">{p.brandName}</p>
          <h2 className="mt-2 text-4xl md:text-6xl font-black uppercase leading-[0.9] tracking-tight text-black">{titleOf(p)}</h2>
          <p className="mt-4 text-2xl font-black text-black">
            {money(p.price)}
            {onSale && <span className="ml-3 text-base font-bold text-gray-400 line-through">{money(Number(p.originalPrice))}</span>}
          </p>
          {colors.length > 0 && (
            <div className="mt-6">
              <p className="text-[11px] font-extrabold uppercase tracking-widest text-gray-500">Color · {colors.join(', ')}</p>
              <div className="mt-2 flex gap-2">
                {colors.map((c) => (
                  <span key={c} title={c} className="w-6 h-6 rounded-full border border-gray-300" style={{ background: COLORS[c] || '#e5e5e5' }} />
                ))}
              </div>
            </div>
          )}
          <div className="mt-6">
            <p className={`text-[11px] font-extrabold uppercase tracking-widest ${state === 'pick' ? 'text-orange-600' : 'text-gray-500'}`}>
              {state === 'pick' ? 'Pick your size first' : 'Size'}
            </p>
            {sizes.length ? (
              <div className="mt-2 flex flex-wrap gap-2">
                {sizes.map((s) => (
                  <button key={s} onClick={() => { setSize(s); if (state !== 'busy') setState('idle'); }} aria-pressed={size === s}
                    className={`min-w-12 h-11 px-3 rounded-full border text-sm font-bold transition-colors ${size === s ? 'bg-black text-white border-black' : 'bg-white text-black border-gray-300 hover:border-black'}`}>
                    {s}
                  </button>
                ))}
              </div>
            ) : <p className="mt-2 text-sm text-gray-500">Sold out right now.</p>}
          </div>
          <div className="mt-8 flex flex-col gap-3">
            {state === 'added' ? (
              <button onClick={onOpenBag} className="h-14 rounded-full bg-black text-white font-extrabold uppercase tracking-wider flex items-center justify-center gap-2">
                <ShoppingBag size={18} /> In your bag ({bagCount}) · View bag
              </button>
            ) : (
              <button onClick={add} disabled={!sizes.length || state === 'busy'}
                className="h-14 rounded-full bg-black text-white font-extrabold uppercase tracking-wider disabled:opacity-40 flex items-center justify-center gap-2">
                <ShoppingBag size={18} /> {state === 'busy' ? 'Adding…' : 'Add to bag'}
              </button>
            )}
            <button onClick={() => { onClose(); onOpenProduct(p); }} className="h-12 text-sm font-bold underline underline-offset-4 text-gray-700">
              See all photos and details
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

/* ---------- floating shoes ---------- */
// Where each shoe sits by its distance from the one in front (d): percent of the stage.
const SLOTS: Record<string, { x: number; y: number; s: number; o: number; z: number }> = {
  '-2': { x: 6, y: 96, s: 0.24, o: 0, z: 1 },
  '-1': { x: 22, y: 84, s: 0.38, o: 1, z: 3 },
  '0': { x: 50, y: 56, s: 1, o: 1, z: 5 },
  '1': { x: 76, y: 30, s: 0.42, o: 1, z: 4 },
  '2': { x: 90, y: 13, s: 0.27, o: 1, z: 2 },
  '3': { x: 98, y: 2, s: 0.18, o: 0, z: 1 },
};

function Hero({ shoes, ready, onPick, onOpen3D, onShop, label }: {
  shoes: Product[]; ready: boolean; onPick: (p: Product) => void; onOpen3D: () => void; onShop: () => void; label: string;
}) {
  const [active, setActive] = useState(0);
  const [paused, setPaused] = useState(false);
  const drag = useRef<{ x: number; moved: boolean } | null>(null);
  const n = shoes.length;
  const go = useCallback((k: number) => { if (n) setActive((a) => (a + k + n) % n); }, [n]);
  useEffect(() => { if (active >= n) setActive(0); }, [n, active]);
  useEffect(() => {
    if (paused || n < 2 || reduceMotion()) return;
    const t = window.setInterval(() => go(1), 5200);
    return () => window.clearInterval(t);
  }, [paused, n, go]);
  const cur = shoes[active];
  const pause = () => setPaused(true);
  return (
    <section className="relative bg-white overflow-hidden" aria-label="Featured shoes"
      onKeyDown={(e) => { if (e.key === 'ArrowRight') { pause(); go(1); } if (e.key === 'ArrowLeft') { pause(); go(-1); } }}>
      {/* a big, faint FLEX behind the shoes */}
      <div aria-hidden className="pointer-events-none select-none absolute inset-x-0 top-1/2 -translate-y-1/2 text-center font-black italic uppercase tracking-tighter leading-none text-[38vw] md:text-[22vw] text-gray-100">FLEX</div>
      <div className="relative max-w-7xl mx-auto px-5 md:px-10 pt-8 md:pt-0 md:min-h-[78vh] grid md:grid-cols-[0.9fr_1.4fr] items-center">
        <div className="relative z-10 md:py-24">
          {label && <p className="text-[11px] font-extrabold uppercase tracking-[0.3em] text-orange-600">{label}</p>}
          <div className="mt-3 min-h-[6.5rem] md:min-h-[12rem]" aria-live="polite">
            {cur ? (
              <div key={cur.Product_ID} className="flex-landing-rise">
                <p className="text-sm md:text-base font-extrabold uppercase tracking-widest text-gray-500">{cur.brandName}</p>
                <h1 className="text-4xl sm:text-5xl md:text-7xl font-black uppercase leading-[0.88] tracking-tight text-black">{titleOf(cur)}</h1>
                <p className="mt-3 text-lg md:text-xl font-black text-black">{money(cur.price)}</p>
              </div>
            ) : (
              <h1 className="text-4xl md:text-7xl font-black uppercase leading-[0.88] tracking-tight text-black">Shoes, clothes<br />and more</h1>
            )}
          </div>
          <div className="mt-6 hidden md:flex flex-wrap gap-3">
            {cur && <button onClick={() => onPick(cur)} className="h-12 px-6 rounded-full bg-black text-white text-sm font-extrabold uppercase tracking-wider">View this pair</button>}
            <button onClick={onOpen3D} className="h-12 px-6 rounded-full bg-orange-600 text-white text-sm font-extrabold uppercase tracking-wider flex items-center gap-2"><Box size={16} /> Walk into the 3D store</button>
            <button onClick={onShop} className="h-12 px-4 text-sm font-extrabold uppercase tracking-wider flex items-center gap-1 text-black">Shop all <ArrowRight size={16} /></button>
          </div>
        </div>

        <div className="relative h-[360px] sm:h-[440px] md:h-[78vh] touch-pan-y"
          onPointerDown={(e) => { drag.current = { x: e.clientX, moved: false }; }}
          onPointerMove={(e) => { if (drag.current && Math.abs(e.clientX - drag.current.x) > 12) drag.current.moved = true; }}
          onPointerUp={(e) => {
            const d = drag.current; drag.current = null;
            if (d && d.moved) { pause(); go(e.clientX < d.x ? 1 : -1); }
          }}
          onPointerCancel={() => { drag.current = null; }}>
          {!ready && <div className="absolute left-1/2 top-[56%] -translate-x-1/2 -translate-y-1/2 w-2/3 h-24 rounded-full bg-gray-100 animate-pulse" aria-hidden />}
          {shoes.map((p, i) => {
            let d = i - active;
            if (d > n / 2) d -= n; if (d < -n / 2) d += n;
            const slot = SLOTS[String(Math.max(-2, Math.min(3, d)))] || SLOTS['3'];
            const front = d === 0;
            return (
              <button key={p.Product_ID} type="button"
                aria-label={front ? `View ${p.brandName} ${titleOf(p)}` : `Show ${p.brandName} ${titleOf(p)}`}
                tabIndex={slot.o ? 0 : -1}
                onClick={() => { if (drag.current?.moved) return; pause(); if (front) onPick(p); else setActive(i); }}
                className="absolute w-[78%] md:w-[64%] aspect-[16/10] transition-all duration-700 ease-[cubic-bezier(.2,.8,.2,1)] focus:outline-none focus-visible:ring-2 focus-visible:ring-orange-500 rounded-3xl"
                style={{ left: `${slot.x}%`, top: `${slot.y}%`, transform: `translate(-50%,-50%) scale(${slot.s})`, opacity: slot.o, zIndex: slot.z, pointerEvents: slot.o ? 'auto' : 'none' }}>
                <div className={`w-full h-full ${front ? 'flex-landing-float' : ''}`}>
                  <CutPhoto p={p} kind="shoe" size={front || Math.abs(d) <= 1 ? 'large' : 'small'} className="w-full h-full" />
                </div>
                {front && <span aria-hidden className="absolute left-1/2 -translate-x-1/2 bottom-[2%] w-1/2 h-4 rounded-[50%] bg-black/10 blur-md flex-landing-shadow" />}
              </button>
            );
          })}
          {n > 1 && (
            <div className="absolute bottom-2 md:bottom-10 left-0 right-0 flex items-center justify-center gap-3 z-10">
              <button onClick={() => { pause(); go(-1); }} aria-label="Previous shoe" className="w-11 h-11 rounded-full bg-white border border-gray-200 grid place-items-center shadow-sm"><ChevronLeft size={18} /></button>
              <div className="flex gap-1.5">
                {shoes.map((p, i) => <span key={p.Product_ID} className={`h-1.5 rounded-full transition-all ${i === active ? 'w-6 bg-black' : 'w-1.5 bg-gray-300'}`} />)}
              </div>
              <button onClick={() => { pause(); go(1); }} aria-label="Next shoe" className="w-11 h-11 rounded-full bg-white border border-gray-200 grid place-items-center shadow-sm"><ChevronRight size={18} /></button>
            </div>
          )}
        </div>

        <div className="md:hidden relative z-10 pt-4 pb-8 grid grid-cols-2 gap-2">
          {cur && <button onClick={() => onPick(cur)} className="h-12 rounded-full bg-black text-white text-xs font-extrabold uppercase tracking-wider">View this pair</button>}
          <button onClick={onOpen3D} className={`h-12 rounded-full bg-orange-600 text-white text-xs font-extrabold uppercase tracking-wider flex items-center justify-center gap-1.5 ${cur ? '' : 'col-span-2'}`}><Box size={15} /> 3D store</button>
        </div>
      </div>
    </section>
  );
}

/* ---------- a hanger: shoulders for tops, a clip bar for pants ---------- */
function Hanger({ pants }: { pants: boolean }) {
  return (
    <svg aria-hidden viewBox="0 0 160 60" className="relative z-10 w-[86%] h-auto overflow-visible">
      {/* hook, curled over the rail */}
      <path d="M80 36 V22 C80 15 90 15 90 9 C90 3 85 0 80 0 C75 0 71 3 71 8" fill="none" stroke="#b8bcc2" strokeWidth="3.5" strokeLinecap="round" />
      {pants ? (
        <g>
          <path d="M80 34 L80 42" stroke="#2a2a2a" strokeWidth="4" />
          <path d="M14 44 H146" stroke="#2a2a2a" strokeWidth="6" strokeLinecap="round" />
          <rect x="28" y="44" width="11" height="15" rx="2" fill="#2a2a2a" />
          <rect x="121" y="44" width="11" height="15" rx="2" fill="#2a2a2a" />
        </g>
      ) : (
        <path d="M80 34 L10 52 Q3 55 8 58 L152 58 Q157 55 150 52 Z" fill="none" stroke="#9a7650" strokeWidth="5" strokeLinejoin="round" />
      )}
    </svg>
  );
}

/* ---------- clothes on a rail ---------- */
function Rail({ items, onPick, onShop, title, kicker }: { items: Product[]; onPick: (p: Product) => void; onShop: () => void; title: string; kicker?: string | null }) {
  const ref = useRef<HTMLDivElement>(null);
  const scroll = (k: number) => ref.current?.scrollBy({ left: k * ref.current.clientWidth * 0.7, behavior: 'smooth' });
  if (!items.length) return null;
  return (
    <section className="bg-white py-14 md:py-20 border-t border-gray-100" aria-label="Clothes on the rail">
      <div className="max-w-7xl mx-auto px-5 md:px-10 flex items-end justify-between gap-4">
        <div>
          {kicker && <p className="text-[11px] font-extrabold uppercase tracking-[0.3em] text-orange-600">{kicker}</p>}
          <h2 className="mt-1 text-3xl md:text-5xl font-black uppercase tracking-tight text-black">{title}</h2>
        </div>
        <div className="flex gap-2">
          <button onClick={() => scroll(-1)} aria-label="Scroll clothes left" className="hidden md:grid w-11 h-11 rounded-full border border-gray-200 place-items-center"><ChevronLeft size={18} /></button>
          <button onClick={() => scroll(1)} aria-label="Scroll clothes right" className="hidden md:grid w-11 h-11 rounded-full border border-gray-200 place-items-center"><ChevronRight size={18} /></button>
          <button onClick={onShop} className="h-11 px-4 rounded-full border border-black text-xs font-extrabold uppercase tracking-wider">See all</button>
        </div>
      </div>
      <div className="relative mt-8">
        <div aria-hidden className="absolute left-0 right-0 top-[5px] h-[7px] rounded-full bg-gradient-to-b from-gray-200 via-gray-400 to-gray-600 shadow-[0_2px_3px_rgba(0,0,0,0.18)]" />
        <div ref={ref} className="relative flex gap-3 md:gap-5 overflow-x-auto snap-x snap-mandatory px-5 md:px-10 pb-4 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {items.map((p) => (
            <button key={p.Product_ID} onClick={() => onPick(p)} aria-label={`View ${p.brandName} ${titleOf(p)}`}
              className="group snap-start shrink-0 w-[42vw] sm:w-[30vw] md:w-[200px] text-left flex flex-col items-center">
              <Hanger pants={cat(p) === 'pants'} />
              <div className="w-full aspect-[3/4] -mt-2 origin-top transition-transform duration-300 group-hover:-rotate-2 group-active:rotate-2">
                <CutPhoto p={p} kind="pack" className="w-full h-full" />
              </div>
              <p className="mt-3 w-full text-[11px] font-extrabold uppercase tracking-widest text-gray-500 truncate">{p.brandName}</p>
              <p className="w-full text-sm font-black uppercase text-black truncate">{titleOf(p)}</p>
              <p className="w-full text-sm font-bold text-black">{money(p.price)}</p>
            </button>
          ))}
        </div>
      </div>
    </section>
  );
}

/* ---------- the shop grid ---------- */
const FILTERS: { key: string; label: string; test: (p: Product) => boolean }[] = [
  { key: 'all', label: 'All', test: () => true },
  { key: 'shoes', label: 'Shoes', test: isShoe },
  { key: 'clothes', label: 'Clothes', test: isCloth },
  { key: 'accessories', label: 'Accessories', test: (p) => cat(p) === 'accessories' },
  { key: 'underwear', label: 'Underwear', test: (p) => cat(p) === 'underwear' },
  { key: 'socks', label: 'Socks', test: (p) => cat(p) === 'socks' },
];

function Grid({ products, onPick, onShop, title, kicker, filters }: { products: Product[]; onPick: (p: Product) => void; onShop: () => void; title: string; kicker?: string | null; filters?: string[] }) {
  const [filter, setFilter] = useState('all');
  const [count, setCount] = useState(16);
  const list = useMemo(() => products.filter(FILTERS.find((f) => f.key === filter)!.test), [products, filter]);
  return (
    <section className="bg-white py-14 md:py-20 border-t border-gray-100" aria-label="The FLEX shop">
      <div className="max-w-7xl mx-auto px-5 md:px-10">
        {kicker && <p className="text-[11px] font-extrabold uppercase tracking-[0.3em] text-orange-600">{kicker}</p>}
        <h2 className="mt-1 text-3xl md:text-5xl font-black uppercase tracking-tight text-black">{title}</h2>
        <div className="mt-6 flex gap-2 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden -mx-5 px-5">
          {FILTERS.filter((f) => f.key === 'all' || ((!filters || filters.some((x) => x.toLowerCase() === f.key)) && products.some(f.test))).map((f) => (
            <button key={f.key} onClick={() => { setFilter(f.key); setCount(16); }} aria-pressed={filter === f.key}
              className={`shrink-0 h-10 px-4 rounded-full text-xs font-extrabold uppercase tracking-wider border ${filter === f.key ? 'bg-black text-white border-black' : 'bg-white text-black border-gray-300'}`}>
              {f.label}
            </button>
          ))}
        </div>
        <div className="mt-8 grid grid-cols-2 md:grid-cols-4 gap-x-4 gap-y-10 md:gap-x-8">
          {list.slice(0, count).map((p) => (
            <button key={p.Product_ID} onClick={() => onPick(p)} className="group text-left" aria-label={`View ${p.brandName} ${titleOf(p)}`}>
              <div className="aspect-square bg-white flex items-center justify-center p-3 transition-transform duration-300 group-hover:-translate-y-1">
                <img src={photoOf(p)} alt="" loading="lazy" draggable={false} className="max-w-full max-h-full object-contain mix-blend-multiply" />
              </div>
              <p className="mt-3 text-[11px] font-extrabold uppercase tracking-widest text-gray-500 truncate">{p.brandName}</p>
              <p className="text-sm font-black uppercase text-black truncate">{titleOf(p)}</p>
              <p className="text-sm font-bold text-black">{money(p.price)}</p>
            </button>
          ))}
        </div>
        <div className="mt-12 flex flex-wrap justify-center gap-3">
          {count < list.length && (
            <button onClick={() => setCount((c) => c + 16)} className="h-12 px-6 rounded-full border border-black text-sm font-extrabold uppercase tracking-wider">Show more</button>
          )}
          <button onClick={onShop} className="h-12 px-6 rounded-full bg-black text-white text-sm font-extrabold uppercase tracking-wider flex items-center gap-2">Open the full shop <ArrowRight size={16} /></button>
        </div>
      </div>
    </section>
  );
}

/* ---------- 3D store call-out ---------- */
function ThreeDBand({ onOpen3D, title, text }: { onOpen3D: () => void; title: string; text?: string | null }) {
  return (
    <section className="bg-black text-white">
      <button onClick={onOpen3D} className="w-full max-w-7xl mx-auto px-5 md:px-10 py-10 md:py-14 flex flex-col md:flex-row md:items-center justify-between gap-4 text-left">
        <div>
          <p className="text-[11px] font-extrabold uppercase tracking-[0.3em] text-orange-500">New</p>
          <p className="mt-1 text-2xl md:text-4xl font-black uppercase tracking-tight">{title}</p>
          {text && <p className="mt-2 text-sm text-gray-400">{text}</p>}
        </div>
        <span className="shrink-0 h-12 px-6 rounded-full bg-orange-600 text-white text-sm font-extrabold uppercase tracking-wider flex items-center gap-2 self-start md:self-auto"><Box size={16} /> Enter the 3D store</span>
      </button>
    </section>
  );
}

/* ---------- the page ---------- */
const STYLE = `
@keyframes flexLandingFloat { 0%,100% { transform: translateY(0) } 50% { transform: translateY(-10px) } }
@keyframes flexLandingShadow { 0%,100% { transform: translateX(-50%) scaleX(1); opacity: 1 } 50% { transform: translateX(-50%) scaleX(.86); opacity: .7 } }
@keyframes flexLandingRise { from { transform: translateY(14px); opacity: 0 } to { transform: none; opacity: 1 } }
@keyframes flexLandingFade { from { opacity: 0 } to { opacity: 1 } }
.flex-landing-float { animation: flexLandingFloat 4.2s ease-in-out infinite }
.flex-landing-shadow { animation: flexLandingShadow 4.2s ease-in-out infinite }
.flex-landing-rise { animation: flexLandingRise .55s cubic-bezier(.2,.8,.2,1) both }
.flex-landing-fade { animation: flexLandingFade .25s ease-out both }
@media (prefers-reduced-motion: reduce) { .flex-landing-float, .flex-landing-shadow, .flex-landing-rise, .flex-landing-fade { animation: none } }
`;

/* ---------- a row of products (tag, category, new in, best sellers, on sale) ---------- */
function ProductRow({ items, onPick, onShop, title, kicker }: { items: Product[]; onPick: (p: Product) => void; onShop: () => void; title: string; kicker?: string | null }) {
  if (!items.length) return null;
  return (
    <section className="bg-white py-12 md:py-16 border-t border-gray-100" aria-label={title}>
      <div className="max-w-7xl mx-auto px-5 md:px-10 flex items-end justify-between gap-4">
        <div>
          {kicker && <p className="text-[11px] font-extrabold uppercase tracking-[0.3em] text-orange-600">{kicker}</p>}
          <h2 className="mt-1 text-3xl md:text-5xl font-black uppercase tracking-tight text-black">{title}</h2>
        </div>
        <button onClick={onShop} className="h-11 px-4 rounded-full border border-black text-xs font-extrabold uppercase tracking-wider shrink-0">See all</button>
      </div>
      <div className="mt-8 flex gap-4 md:gap-6 overflow-x-auto snap-x px-5 md:px-10 pb-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {items.map((p) => (
          <button key={p.Product_ID} onClick={() => onPick(p)} className="group snap-start shrink-0 w-[44vw] sm:w-[30vw] md:w-[230px] text-left" aria-label={`View ${p.brandName} ${titleOf(p)}`}>
            <div className="aspect-square bg-white flex items-center justify-center p-3 transition-transform duration-300 group-hover:-translate-y-1">
              <img src={photoOf(p)} alt="" loading="lazy" draggable={false} className="max-w-full max-h-full object-contain mix-blend-multiply" />
            </div>
            <p className="mt-3 text-[11px] font-extrabold uppercase tracking-widest text-gray-500 truncate">{p.brandName}</p>
            <p className="text-sm font-black uppercase text-black truncate">{titleOf(p)}</p>
            <p className="text-sm font-bold text-black">{money(p.price)}</p>
          </button>
        ))}
      </div>
    </section>
  );
}

/* ---------- brand buttons ---------- */
function Brands({ products, title, kicker, onShopBrand }: { products: Product[]; title: string; kicker?: string | null; onShopBrand?: (b: string) => void }) {
  const brands = Array.from(new Set(products.map((p) => String(p.brandName || '').trim()).filter(Boolean))).sort((a, b) => a.localeCompare(b));
  if (!brands.length) return null;
  return (
    <section className="bg-white py-12 md:py-16 border-t border-gray-100" aria-label={title}>
      <div className="max-w-7xl mx-auto px-5 md:px-10">
        {kicker && <p className="text-[11px] font-extrabold uppercase tracking-[0.3em] text-orange-600">{kicker}</p>}
        <h2 className="mt-1 text-3xl md:text-5xl font-black uppercase tracking-tight text-black">{title}</h2>
        <div className="mt-6 flex flex-wrap gap-2">
          {brands.map((b) => (
            <button key={b} onClick={() => onShopBrand?.(b)} className="h-11 px-5 rounded-full border border-gray-300 hover:border-black text-sm font-black uppercase tracking-wide">{b}</button>
          ))}
        </div>
      </div>
    </section>
  );
}

/* ---------- floating shoes, with its own pick of cut-outs ---------- */
function HeroSection({ section, withPhotos, onPick, onOpen3D, onShop }: {
  section: HomepageSectionSetting; withPhotos: Product[]; onPick: (p: Product) => void; onOpen3D: () => void; onShop: () => void;
}) {
  const max = Math.max(2, Math.min(12, Number(section.settings?.count) || 7));
  const src = sectionSource(section);
  // shoes by default; a tag or a category can bring in anything
  const candidates = useMemo(() => {
    const pool = src === 'tag' || src === 'category' ? withPhotos : withPhotos.filter(isShoe);
    if (src === 'newest') return [...pool].sort((a, b) => Number(!!b.onSale) - Number(!!a.onSale) || newest(a, b)).slice(0, Math.ceil(max * 2.6));
    return pickProducts({ ...section, settings: { ...(section.settings || {}), count: max * 3 } }, pool);
  }, [withPhotos, section, src, max]);
  const [ids, setIds] = useState<string[]>([]);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let alive = true;
    setIds([]); setReady(false);
    const ok: string[] = [];
    (async () => {
      for (const p of candidates) {
        if (!alive || ok.length >= max) break;
        const r = await getCutout(photoOf(p), isShoe(p) ? 'shoe' : 'pack', p.Product_ID, String(p.type || ''), 'large');
        if (!alive) return;
        if (r) { ok.push(p.Product_ID); setIds([...ok]); }
      }
      if (alive) setReady(true);
    })();
    return () => { alive = false; };
  }, [candidates, max]);
  const shoes = useMemo(() => ids.map((id) => candidates.find((p) => p.Product_ID === id)).filter(Boolean) as Product[], [ids, candidates]);
  return <Hero shoes={shoes} ready={ready || shoes.length > 0} onPick={onPick} onOpen3D={onOpen3D} onShop={onShop} label={section.title} />;
}

export default function LandingPage({ products, cart, availableSizes, addToCart, onOpenBag, onOpenProduct, onOpen3D, onShop, sections, renderBanner, onShopBrand, onShopSection }: LandingPageProps) {
  const withPhotos = useMemo(() => products.filter(hasPhoto), [products]);
  const list = useMemo(() => {
    const rows = (sections || []).filter((s) => s.isVisible && sectionKind(s) !== 'unknown');
    return (rows.length ? rows : DEFAULT_LANDING).slice().sort((a, b) => a.sortOrder - b.sortOrder);
  }, [sections]);

  const [picked, setPicked] = useState<Product | null>(null);
  const bagCount = cart.reduce((a, b) => a + b.quantity, 0);
  const pickedLive = picked ? products.find((p) => p.Product_ID === picked.Product_ID) || picked : null;
  const shopFor = (s: HomepageSectionSetting) => () => {
    if (sectionSource(s) === 'tag' && onShopSection) {
      onShopSection({ title: s.title, tagIds: sectionTagIds(s), match: s.settings?.tagMatch === 'all' ? 'all' : 'any' });
      return;
    }
    const cats = s.settings?.categories;
    onShop(Array.isArray(cats) && cats.length === 1 ? cats[0] : undefined);
  };

  return (
    <div className="bg-white">
      <style>{STYLE}</style>
      {list.map((s, i) => {
        const kind = sectionKind(s);
        const k = `${kind}-${i}`;
        if (kind === 'hero') return <HeroSection key={k} section={s} withPhotos={withPhotos} onPick={setPicked} onOpen3D={onOpen3D} onShop={() => onShop()} />;
        if (kind === 'rail') {
          const tagged = sectionSource(s) === 'tag';
          const items = pickProducts(s, tagged ? withPhotos : withPhotos.filter(isCloth), tagged ? [] : ['Tops', 'Pants']);
          return <Rail key={k} items={items} onPick={setPicked} onShop={shopFor(s)} title={s.title} kicker={s.subtitle} />;
        }
        if (kind === 'threeD') return <ThreeDBand key={k} onOpen3D={onOpen3D} title={s.title} text={s.subtitle} />;
        if (kind === 'grid') {
          const filters = Array.isArray(s.settings?.filters) && s.settings!.filters.length ? s.settings!.filters : GRID_FILTERS;
          return <Grid key={k} products={withPhotos} onPick={setPicked} onShop={() => onShop()} title={s.title} kicker={s.subtitle} filters={filters} />;
        }
        if (kind === 'banner') return renderBanner ? <React.Fragment key={k}>{renderBanner()}</React.Fragment> : null;
        if (kind === 'brands') return <Brands key={k} products={withPhotos} title={s.title} kicker={s.subtitle} onShopBrand={onShopBrand} />;
        if (kind === 'products') return <ProductRow key={k} items={pickProducts(s, withPhotos)} onPick={setPicked} onShop={shopFor(s)} title={s.title} kicker={s.subtitle} />;
        return null;
      })}
      {pickedLive && (
        <QuickView p={pickedLive} sizes={availableSizes(pickedLive)} bagCount={bagCount}
          onClose={() => setPicked(null)} addToCart={addToCart} onOpenProduct={onOpenProduct} onOpenBag={() => { setPicked(null); onOpenBag(); }} />
      )}
    </div>
  );
}
