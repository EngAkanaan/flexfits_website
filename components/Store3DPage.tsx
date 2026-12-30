import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { X, ShoppingBag, MapPin, ChevronLeft, ChevronRight, ArrowLeft } from 'lucide-react';
import type { CartItem, Product } from '../types';
// Plain JS scene, shared with the private preview page.
import { createStore3D } from './store3d/scene.js';

/** What the scene needs to know about one product. */
interface SceneItem {
  id: string; b: string; n: string; c: string; g: string; t: string;
  s: string[]; p: number; col: string[]; img?: string;
}
interface SelectedItem { d: SceneItem }
interface StoreScene {
  places: { key: string; title: string; sub: string }[];
  sizes: { label: string; count: number }[];
  enter(): void; goTo(key: string): void; goToSize(i: number): void;
  step(k: number): void; close(): void; setJoy(x: number, y: number): void; resize(): void; dispose(): void;
  /** Fill the hand basket with what is in the bag ("productId::size" keys). */
  setBasket(keys: string[]): void;
  /** Photos the cut-out step could not clean, with the reason. */
  photoNotes(): [string, string][];
}

interface Store3DPageProps {
  products: Product[];
  isLoading: boolean;
  cart: CartItem[];
  /** Sizes of a product that can be bought right now. */
  availableSizes: (product: Product) => string[];
  /** The store's own addToCart: holds the stock, same as the product page. */
  addToCart: (product: Product, size: string, quantity?: number) => Promise<boolean>;
  onOpenBag: () => void;
  onOpenProduct: (product: Product) => void;
  onExit: () => void;
}

const money = (n: number) => '$' + (Math.round(n * 100) / 100).toLocaleString('en-US');

function toSceneItem(p: Product, sizes: string[]): SceneItem {
  const colors = Array.isArray(p.colors) && p.colors.length ? p.colors : String(p.color || '').split(',').map((c) => c.trim()).filter(Boolean);
  return {
    id: p.Product_ID,
    b: String(p.brandName || '').trim(),
    n: String(p.productName || p.name || '').trim(),
    c: String(p.category),
    g: String(p.gender),
    t: String(p.type || '').trim(),
    s: sizes,
    p: Number(p.price || 0),
    col: colors,
    img: p.image || (Array.isArray(p.images) ? p.images[0] : undefined) || undefined,
  };
}

export default function Store3DPage({ products, isLoading, cart, availableSizes, addToCart, onOpenBag, onOpenProduct, onExit }: Store3DPageProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const sceneRef = useRef<StoreScene | null>(null);
  const [started, setStarted] = useState(false);
  const [where, setWhere] = useState('');
  const [hint, setHint] = useState(true);
  const [selected, setSelected] = useState<SelectedItem | null>(null);
  const [size, setSize] = useState<string | null>(null);
  const [goOpen, setGoOpen] = useState(false);
  const [adding, setAdding] = useState(false);
  const [photos, setPhotos] = useState<[number, number]>([0, 0]);
  const [failed, setFailed] = useState(false);
  // /3d?photos lists the shoe photos that could not be cut out cleanly, for whoever looks after the photos
  const showPhotoNotes = typeof window !== 'undefined' && new URLSearchParams(window.location.search).has('photos');
  const [notes, setNotes] = useState<[string, string][]>([]);
  const [menu, setMenu] = useState<{ places: StoreScene['places']; sizes: StoreScene['sizes'] }>({ places: [], sizes: [] });

  // the basket in your hand always shows what is in the store's bag
  const cartKeys = useMemo(() => cart.map((c) => `${c.Product_ID}::${c.selectedSize}`), [cart]);
  const cartKeysRef = useRef<string[]>(cartKeys);
  cartKeysRef.current = cartKeys;
  useEffect(() => { sceneRef.current?.setBasket(cartKeys); }, [cartKeys]);

  const byId = useMemo(() => new Map(products.map((p) => [p.Product_ID, p])), [products]);
  const sceneProducts = useMemo(
    () => products.map((p) => [p, availableSizes(p)] as const).filter(([, s]) => s.length > 0).map(([p, s]) => toSceneItem(p, s)),
    // Build the room once per product list; stock changes after that are checked again when adding.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [products.length > 0]
  );

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || sceneProducts.length === 0) return;
    let scene: StoreScene;
    try {
      scene = createStore3D({
        THREE, canvas, products: sceneProducts, logoUrl: '/3d/flex-logo.webp', logoLightUrl: '/brand/flex-logo-light.webp', posterUrl: '/3d/poster-next-move.webp',
        on: {
          select: (it: SelectedItem | null) => {
            setSelected(it);
            setSize(it && it.d.s.length === 1 ? it.d.s[0] : null);
            if (it) setGoOpen(false);
          },
          counter: onOpenBag,
          where: setWhere,
          hint: () => setTimeout(() => setHint(false), 1200),
          progress: (a: number, b: number) => { setPhotos([a, b]); if (showPhotoNotes && a === b) setNotes(scene.photoNotes()); },
          lost: () => { setFailed(true); setStarted(false); },
        },
      }) as StoreScene;
    } catch (err) {
      console.error('3D store failed to start', err);
      setFailed(true);
      return;
    }
    sceneRef.current = scene;
    if (import.meta.env.VITE_3D_DEBUG) (window as unknown as { __flex3d: unknown }).__flex3d = scene;
    setMenu({ places: scene.places, sizes: scene.sizes });
    scene.setBasket(cartKeysRef.current);
    const ro = new ResizeObserver(() => scene.resize());
    ro.observe(canvas);
    return () => { ro.disconnect(); scene.dispose(); sceneRef.current = null; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sceneProducts]);

  // the page is full screen; stop the store page behind it from scrolling
  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = prev; };
  }, []);

  const product = selected ? byId.get(selected.d.id) : undefined;
  const inBag = (id: string, s: string | null) => s != null && cart.some((c) => c.Product_ID === id && c.selectedSize === s);
  const bagCount = cart.reduce((a, b) => a + b.quantity, 0);

  const add = async () => {
    if (!product || size == null || adding) return;
    setAdding(true);
    try {
      // step back from the wall so you can watch it drop into your basket
      if (await addToCart(product, size, 1)) sceneRef.current?.close();
    } finally { setAdding(false); }
  };

  // joystick for phones
  const joyRef = useRef<HTMLDivElement | null>(null);
  const [knob, setKnob] = useState<[number, number]>([0, 0]);
  const joyId = useRef<number | null>(null);
  const joyMove = (e: React.PointerEvent) => {
    const el = joyRef.current; if (!el) return;
    const r = el.getBoundingClientRect(), cx = r.left + r.width / 2, cy = r.top + r.height / 2, max = r.width / 2 - 10;
    let dx = e.clientX - cx, dy = e.clientY - cy; const m = Math.hypot(dx, dy);
    if (m > max) { dx = (dx / m) * max; dy = (dy / m) * max; }
    setKnob([dx, dy]); sceneRef.current?.setJoy(dx / max, dy / max);
  };
  const joyEnd = (e: React.PointerEvent) => {
    if (e.pointerId !== joyId.current) return;
    joyId.current = null; setKnob([0, 0]); sceneRef.current?.setJoy(0, 0);
  };

  return (
    <div className="fixed inset-0 z-[70] bg-[#20242b] select-none" style={{ fontFamily: 'Inter, sans-serif' }}>
      <canvas ref={canvasRef} className="absolute inset-0 w-full h-full block" style={{ touchAction: 'none' }} aria-label="3D view of the FLEX store" />

      {/* top bar */}
      <div className="absolute top-0 inset-x-0 flex items-center justify-between gap-2 px-3 pointer-events-none" style={{ paddingTop: 'calc(10px + env(safe-area-inset-top))' }}>
        <button onClick={onExit} className="pointer-events-auto bg-white rounded-full h-11 px-4 font-bold text-sm shadow flex items-center gap-1"><ArrowLeft size={16} /> Shop</button>
        <div className="flex gap-2 pointer-events-auto">
          <button onClick={() => { setGoOpen(true); sceneRef.current?.close(); }} disabled={!started} className="bg-white rounded-full h-11 px-4 font-bold text-sm shadow flex items-center gap-1 disabled:opacity-50"><MapPin size={16} /> Go to</button>
          <button onClick={onOpenBag} className="bg-white rounded-full h-11 px-4 font-bold text-sm shadow flex items-center gap-2" aria-label={`Open bag, ${bagCount} items`}>
            <ShoppingBag size={16} /> Bag <span className="bg-orange-600 text-white rounded-full min-w-[22px] h-[22px] px-1.5 text-xs grid place-items-center">{bagCount}</span>
          </button>
        </div>
      </div>
      {started && where && (
        <div className="absolute left-1/2 -translate-x-1/2 bg-white/90 rounded-full px-3 py-1.5 text-xs font-extrabold pointer-events-none whitespace-nowrap" style={{ top: 'calc(64px + env(safe-area-inset-top))' }}>{where}</div>
      )}
      {started && hint && !selected && (
        <div className="absolute left-1/2 -translate-x-1/2 bg-black/80 text-white text-xs font-semibold px-3.5 py-2.5 rounded-xl text-center pointer-events-none max-w-[60%]" style={{ bottom: 'calc(18px + env(safe-area-inset-bottom))' }}>
          Drag to look around. Tap the floor to walk, or tap any item.
        </div>
      )}
      {started && (
        <div
          ref={joyRef}
          className="absolute left-[18px] w-[110px] h-[110px] rounded-full bg-white/35 border-2 border-white/75 hidden [@media(pointer:coarse)]:block"
          style={{ bottom: 'calc(18px + env(safe-area-inset-bottom))', touchAction: 'none' }}
          onPointerDown={(e) => { joyId.current = e.pointerId; (e.target as HTMLElement).setPointerCapture(e.pointerId); joyMove(e); setHint(false); }}
          onPointerMove={(e) => { if (e.pointerId === joyId.current) joyMove(e); }}
          onPointerUp={joyEnd} onPointerCancel={joyEnd}
          aria-hidden="true"
        >
          <i className="absolute left-1/2 top-1/2 w-[46px] h-[46px] -ml-[23px] -mt-[23px] rounded-full bg-white shadow" style={{ transform: `translate(${knob[0]}px,${knob[1]}px)` }} />
        </div>
      )}

      {/* welcome */}
      {!started && (
        <div className="absolute inset-0 grid place-items-center p-6 text-center text-white" style={{ background: 'linear-gradient(180deg,rgba(32,36,43,.35),rgba(32,36,43,.9))' }}>
          <div className="max-w-md">
            <img src="/brand/flex-logo-light.webp" alt="FLEX Outlet, Your Home For Real Brands" className="w-[min(70vw,300px)] mx-auto" />
            <p className="mt-4 mb-6 font-medium">Walk into the FLEX store with your basket. Shoes come first along both walls, starting with size 36 on the right, then clothes, accessories and socks, with the counter at the back.</p>
            <button
              onClick={() => { setStarted(true); sceneRef.current?.enter(); }}
              disabled={failed || isLoading || menu.places.length === 0}
              className="bg-orange-600 text-white rounded-xl px-8 h-14 font-bold text-lg disabled:opacity-60"
            >
              {failed ? 'The 3D store could not load on this device' : isLoading || menu.places.length === 0 ? 'Loading the store…' : 'Enter the store'}
            </button>
            {photos[1] > 0 && photos[0] < photos[1] && <small className="block mt-3 text-xs opacity-80">Loading shoe photos {photos[0]}/{photos[1]}</small>}
          </div>
        </div>
      )}

      {showPhotoNotes && (
        <div className="absolute left-3 right-3 bg-white/95 rounded-2xl p-3 text-xs max-h-[40vh] overflow-y-auto shadow" style={{ top: 'calc(110px + env(safe-area-inset-top))' }}>
          <p className="font-extrabold mb-1">Shoe photos to check ({photos[0]}/{photos[1]} loaded): {notes.length}</p>
          {notes.map(([id, why], i) => {
            const p = byId.get(id);
            return <p key={i}><b>{id}</b> {p ? `${p.brandName} ${p.type}` : ''}: {why}</p>;
          })}
        </div>
      )}

      {/* item details */}
      <div
        role="dialog" aria-label="Item details"
        className={`absolute inset-x-0 bottom-0 mx-auto max-w-xl bg-white rounded-t-3xl shadow-2xl p-5 transition-transform duration-300 ${selected && product ? 'translate-y-0' : 'translate-y-[110%]'}`}
        style={{ paddingBottom: 'calc(20px + env(safe-area-inset-bottom))' }}
      >
        {selected && product && (
          <>
            <button onClick={() => sceneRef.current?.close()} className="absolute top-2 right-2 w-11 h-11 grid place-items-center rounded-full" aria-label="Close"><X size={20} /></button>
            <div className="flex items-center gap-3 mr-12">
              {product.image ? <img src={product.image} alt="" className="w-16 h-16 object-contain rounded-lg bg-gray-50 flex-none" loading="lazy" /> : null}
              <p className="font-extrabold italic text-2xl uppercase leading-tight">{selected.d.b}</p>
            </div>
            <p className="text-sm text-gray-500 mt-1 mb-3">{[product.category === 'Shoes' ? (product.gender === 'Unisex' ? 'Kids' : product.gender) : product.category, selected.d.t, selected.d.col.join(' and ')].filter(Boolean).join(' · ')}</p>
            <div className="flex items-end justify-between gap-3 flex-wrap">
              {selected.d.s.length === 1
                ? <div className="text-xs font-bold">SIZE<b className="block text-3xl font-extrabold leading-none">{selected.d.s[0]}</b></div>
                : <div className="flex flex-wrap gap-1.5">{selected.d.s.map((s) => (
                    <button key={s} onClick={() => setSize(s)} aria-pressed={s === size}
                      className={`min-h-11 min-w-12 px-3 rounded-lg border-2 font-bold text-sm ${s === size ? 'bg-black text-white border-black' : 'border-gray-200'}`}>{s}</button>
                  ))}</div>}
              <div className="flex items-baseline gap-2">
                {product.onSale && product.originalPrice ? <span className="text-gray-400 line-through text-sm">{money(product.originalPrice)}</span> : null}
                <span className="text-2xl font-extrabold">{money(product.price)}</span>
              </div>
            </div>
            <div className="flex gap-2 mt-4">
              <button onClick={() => sceneRef.current?.step(-1)} className="h-12 px-3 rounded-xl bg-gray-100 font-bold flex items-center" aria-label="Previous item"><ChevronLeft size={18} /></button>
              <button onClick={add} disabled={size == null || adding || inBag(product.Product_ID, size)}
                className="flex-1 h-12 rounded-xl bg-orange-600 text-white font-bold disabled:bg-gray-400">
                {size == null ? 'Pick a size' : inBag(product.Product_ID, size) ? 'In your bag' : adding ? 'Adding…' : 'Add to bag'}
              </button>
              <button onClick={() => sceneRef.current?.step(1)} className="h-12 px-3 rounded-xl bg-gray-100 font-bold flex items-center" aria-label="Next item"><ChevronRight size={18} /></button>
            </div>
            <button onClick={() => onOpenProduct(product)} className="mt-3 text-sm font-semibold underline text-gray-600 min-h-11">See photos and full details</button>
          </>
        )}
      </div>

      {/* go to */}
      <div
        role="dialog" aria-label="Go to"
        className={`absolute inset-x-0 bottom-0 mx-auto max-w-xl bg-white rounded-t-3xl shadow-2xl p-5 max-h-[78vh] overflow-y-auto transition-transform duration-300 ${goOpen ? 'translate-y-0' : 'translate-y-[110%]'}`}
        style={{ paddingBottom: 'calc(20px + env(safe-area-inset-bottom))' }}
      >
        <button onClick={() => setGoOpen(false)} className="absolute top-2 right-2 w-11 h-11 grid place-items-center rounded-full" aria-label="Close"><X size={20} /></button>
        <h2 className="text-xl font-extrabold">Go to</h2>
        <div className="grid grid-cols-2 gap-2 mt-2">
          {menu.places.map((p) => (
            <button key={p.key} onClick={() => { setGoOpen(false); sceneRef.current?.goTo(p.key); }} className="bg-gray-100 rounded-xl px-3 py-2 text-left font-bold text-sm min-h-11">
              {p.title}<small className="block text-xs font-semibold text-gray-500">{p.sub}</small>
            </button>
          ))}
        </div>
        <h3 className="text-sm font-extrabold mt-4 mb-1">Find your size</h3>
        <div className="flex flex-wrap gap-1.5">
          {menu.sizes.map((s, i) => (
            <button key={s.label} onClick={() => { setGoOpen(false); sceneRef.current?.goToSize(i); }} aria-label={`Size ${s.label}, ${s.count} pairs`}
              className="min-h-11 min-w-12 px-3 rounded-lg border-2 border-gray-200 font-bold text-sm">{s.label === 'KIDS' ? 'Kids' : s.label}</button>
          ))}
        </div>
        <p className="text-xs text-gray-500 mt-3">Sizes start with 36 on the right wall by the door and go up toward the back, then carry on along the left wall back toward the door.</p>
      </div>
    </div>
  );
}
