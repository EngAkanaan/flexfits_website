// Turns a product photo into a see-through cut-out (blob URL), once per photo per visit.
// Work runs a couple at a time so a phone stays smooth; failures fall back to the photo.
import { useEffect, useState } from 'react';
import { cutOutImage } from './cutout.js';

export type CutKind = 'shoe' | 'pack';
type Result = { url: string; aspect: number } | null;

const PHONE = typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)').matches;
const cache = new Map<string, Promise<Result>>();
const queue: Array<() => void> = [];
let busy = 0;

function pump() {
  while (busy < 2 && queue.length) {
    busy += 1;
    const job = queue.shift()!;
    job();
  }
}

function run(url: string, kind: CutKind, id: string, type: string, size: 'large' | 'small'): Promise<Result> {
  return new Promise((resolve) => {
    queue.push(() => {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.decoding = 'async';
      const finish = (r: Result) => { busy -= 1; img.onload = img.onerror = null; resolve(r); pump(); };
      img.onload = () => {
        let out: any = null;
        try {
          const large = size === 'large';
          out = cutOutImage(img, {
            id, type, kind,
            work: large ? (PHONE ? 520 : 760) : (PHONE ? 360 : 480),
            max: large ? (PHONE ? 640 : 960) : (PHONE ? 360 : 480),
          });
        } catch { out = null; }
        if (!out || out.drop || !out.cut) {
          if (out?.c) out.c.width = out.c.height = 0;
          finish(null);
          return;
        }
        const canvas: HTMLCanvasElement = out.c;
        canvas.toBlob((blob) => {
          const aspect = canvas.width / Math.max(1, canvas.height);
          canvas.width = canvas.height = 0;
          finish(blob ? { url: URL.createObjectURL(blob), aspect } : null);
        }, 'image/png');
      };
      img.onerror = () => finish(null);
      img.src = url;
    });
    pump();
  });
}

/** Ask for a cut-out of one photo. Cached for the visit. */
export function getCutout(url: string, kind: CutKind, id = '', type = '', size: 'large' | 'small' = 'small'): Promise<Result> {
  const key = `${size}|${kind}|${url}`;
  if (!cache.has(key)) cache.set(key, run(url, kind, id, type, size));
  return cache.get(key)!;
}

/** undefined while working, null when the photo could not be cut out. */
export function useCutout(url: string | undefined, kind: CutKind, id = '', type = '', size: 'large' | 'small' = 'small') {
  const [res, setRes] = useState<Result | undefined>(undefined);
  useEffect(() => {
    let alive = true;
    if (!url) { setRes(null); return; }
    setRes(undefined);
    getCutout(url, kind, id, type, size).then((r) => { if (alive) setRes(r); });
    return () => { alive = false; };
  }, [url, kind, id, type, size]);
  return res;
}
