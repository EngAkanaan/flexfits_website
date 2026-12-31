import React, { useEffect, useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, Eye, EyeOff, Plus, Trash2, ExternalLink } from 'lucide-react';
import type { HomepageSectionSetting, Tag } from '../../types';
import {
  createHomepageSectionOfKind, deleteHomepageSection, getHomepageSectionSettings, getTags,
  reorderHomepageSections, updateHomepageSectionSetting,
} from '../../services/database';
import { CATEGORY_OPTIONS, GRID_FILTERS, SECTION_KINDS, SOURCE_OPTIONS, sectionKind, sectionSource, sectionTagIds, type SectionKind } from './sections';

/* Admin > Edit Theme: build the store's first page from sections, like a theme editor.
   Each section can be shown or hidden, moved up or down, renamed, pointed at a tag or
   categories, or removed; new sections can be added at the bottom. */

type Draft = { title: string; subtitle: string; tagId: string; settings: Record<string, any> };
const toDraft = (s: HomepageSectionSetting): Draft => ({ title: s.title, subtitle: s.subtitle || '', tagId: s.tagId || '', settings: { ...(s.settings || {}), tagIds: sectionTagIds(s) } });
const draftTags = (d: Draft): string[] => Array.from(new Set([...(Array.isArray(d.settings.tagIds) ? d.settings.tagIds : []), ...(d.tagId ? [d.tagId] : [])].filter(Boolean)));
const LABEL: Record<SectionKind, string> = Object.fromEntries(SECTION_KINDS.map((k) => [k.kind, k.label])) as Record<SectionKind, string>;
const DEFAULTS: Record<string, { title: string; subtitle?: string; settings: Record<string, any> }> = {
  hero: { title: 'Fresh on the wall', settings: { source: 'newest', count: 7 } },
  rail: { title: 'Hanging now', subtitle: 'Clothes', settings: { categories: ['Tops', 'Pants'], count: 16 } },
  products: { title: 'New in', subtitle: 'Just arrived', settings: { source: 'newest', count: 12 } },
  grid: { title: 'Shop FLEX', subtitle: 'Everything in store', settings: { filters: GRID_FILTERS } },
  threeD: { title: 'Walk through the FLEX store in 3D', subtitle: 'Shoes by size on the walls, clothes on the rails, and a basket in your hand.', settings: {} },
  banner: { title: 'Banner slideshow', settings: {} },
  brands: { title: 'Shop by brand', settings: {} },
};

const input = 'w-full p-2 bg-gray-50 border rounded-lg text-sm font-semibold outline-none focus:ring-2 focus:ring-orange-500 min-w-0';
const small = 'text-[10px] font-black uppercase tracking-wider text-gray-500';

function Chips({ options, value, onChange }: { options: string[]; value: string[]; onChange: (v: string[]) => void }) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {options.map((o) => {
        const on = value.includes(o);
        return (
          <button key={o} type="button" aria-pressed={on} onClick={() => onChange(on ? value.filter((x) => x !== o) : [...value, o])}
            className={`px-3 py-1.5 rounded-full border text-[11px] font-black uppercase tracking-wide ${on ? 'bg-black text-white border-black' : 'bg-white text-gray-600 border-gray-300'}`}>
            {o}
          </button>
        );
      })}
    </div>
  );
}

/** Pick any number of tags for a section; products with those tags are what the section shows. */
function TagPicker({ tags, value, match, onChange, onMatch }: { tags: Tag[]; value: string[]; match: 'any' | 'all'; onChange: (ids: string[]) => void; onMatch: (m: 'any' | 'all') => void }) {
  const [q, setQ] = useState('');
  const byId = new Map(tags.map((t) => [t.id, t]));
  const query = q.trim().toLowerCase();
  const shown = tags.filter((t) => !value.includes(t.id) && (!query || t.name.toLowerCase().includes(query))).slice(0, 40);
  return (
    <div className="space-y-2">
      <p className={small}>Tags in this section</p>
      <div className="flex flex-wrap gap-1.5 min-h-[30px]">
        {value.length === 0 && <span className="text-[11px] text-gray-400 font-semibold">No tag yet. Pick one or more below.</span>}
        {value.map((id) => (
          <button key={id} type="button" onClick={() => onChange(value.filter((x) => x !== id))} aria-label={`Remove tag ${byId.get(id)?.name || ''}`}
            className="px-3 py-1.5 rounded-full border text-[11px] font-black uppercase tracking-wide bg-black text-white border-black">
            {byId.get(id)?.name || 'Deleted tag'} ×
          </button>
        ))}
      </div>
      {value.length > 1 && (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className={small}>Show items with</span>
          {(['any', 'all'] as const).map((m) => (
            <button key={m} type="button" aria-pressed={match === m} onClick={() => onMatch(m)}
              className={`px-3 py-1.5 rounded-full border text-[11px] font-black uppercase tracking-wide ${match === m ? 'bg-orange-600 text-white border-orange-600' : 'bg-white text-gray-600 border-gray-300'}`}>
              {m === 'any' ? 'Any of these tags' : 'All of these tags'}
            </button>
          ))}
        </div>
      )}
      <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a tag…" aria-label="Find a tag" className={input} />
      <div className="flex flex-wrap gap-1.5 max-h-40 overflow-y-auto">
        {shown.map((t) => (
          <button key={t.id} type="button" onClick={() => { onChange([...value, t.id]); setQ(''); }}
            className="px-3 py-1.5 rounded-full border text-[11px] font-black uppercase tracking-wide bg-white text-gray-600 border-gray-300 hover:border-black">
            + {t.name}
          </button>
        ))}
        {shown.length === 0 && <span className="text-[11px] text-gray-400 font-semibold">No matching tag. Tags come from the sheet's tags column or Admin "Tags".</span>}
      </div>
    </div>
  );
}

function SourceFields({ kind, draft, setDraft, tags }: { kind: SectionKind; draft: Draft; setDraft: (d: Draft) => void; tags: Tag[] }) {
  const set = draft.settings;
  const put = (patch: Record<string, any>) => setDraft({ ...draft, settings: { ...set, ...patch } });
  if (kind === 'grid') {
    return (
      <div className="space-y-1.5">
        <p className={small}>Category buttons above the grid</p>
        <Chips options={GRID_FILTERS} value={Array.isArray(set.filters) ? set.filters : GRID_FILTERS} onChange={(v) => put({ filters: v })} />
      </div>
    );
  }
  if (!['hero', 'rail', 'products'].includes(kind)) return null;
  const chosen = draftTags(draft);
  const source = kind === 'rail' ? (set.source === 'tag' || chosen.length ? 'tag' : 'category') : sectionSource({ sectionKey: kind, title: '', isVisible: true, sortOrder: 0, id: '', tagId: draft.tagId, settings: set });
  const options = kind === 'rail' ? SOURCE_OPTIONS.filter((o) => o.value === 'category' || o.value === 'tag') : SOURCE_OPTIONS;
  const cats: string[] = Array.isArray(set.categories) ? set.categories : (kind === 'rail' ? ['Tops', 'Pants'] : []);
  return (
    <div className="space-y-2">
      <div className="grid grid-cols-1 sm:grid-cols-[1fr_110px] gap-2">
        <label className="space-y-1">
          <span className={small}>What it shows</span>
          <select value={source} className={input}
            onChange={(e) => { const v = e.target.value; setDraft({ ...draft, tagId: v === 'tag' ? draft.tagId : '', settings: { ...set, source: v, tagIds: v === 'tag' ? chosen : [] } }); }}>
            {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
        </label>
        <label className="space-y-1">
          <span className={small}>How many</span>
          <input type="number" min={1} max={kind === 'hero' ? 12 : 60} value={Number(set.count) || (kind === 'hero' ? 7 : 16)}
            onChange={(e) => put({ count: Math.max(1, Number(e.target.value) || 1) })} className={input} />
        </label>
      </div>
      {source === 'category' && (
        <div className="space-y-1.5">
          <p className={small}>Categories</p>
          <Chips options={CATEGORY_OPTIONS} value={cats} onChange={(v) => put({ categories: v })} />
        </div>
      )}
      {source === 'tag' && (
        <TagPicker tags={tags} value={chosen} match={set.tagMatch === 'all' ? 'all' : 'any'}
          onChange={(ids) => setDraft({ ...draft, tagId: ids[0] || '', settings: { ...set, tagIds: ids } })}
          onMatch={(m) => put({ tagMatch: m })} />
      )}
      {kind === 'hero' && source !== 'category' && source !== 'tag' && (
        <p className="text-[10px] text-gray-400 font-semibold">Shows shoes whose photo can be cut out cleanly.</p>
      )}
    </div>
  );
}

export default function PageBuilder() {
  const [items, setItems] = useState<HomepageSectionSetting[]>([]);
  const [tags, setTags] = useState<Tag[]>([]);
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [newKind, setNewKind] = useState<string>('products');

  const load = async () => {
    setLoading(true); setError('');
    try {
      const [rows, tagRows] = await Promise.all([getHomepageSectionSettings(), getTags()]);
      setItems(rows); setTags(tagRows);
      setDrafts(Object.fromEntries(rows.map((r) => [r.id, toDraft(r)])));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load the page sections.');
    } finally { setLoading(false); }
  };
  useEffect(() => { void load(); }, []);

  const shownCount = useMemo(() => items.filter((i) => i.isVisible && sectionKind(i) !== 'unknown').length, [items]);

  const run = async (id: string, fn: () => Promise<void>) => {
    setBusy(id); setError(''); setSaved(null);
    try { await fn(); } catch (e) { setError(e instanceof Error ? e.message : 'Something went wrong. Try again.'); } finally { setBusy(null); }
  };
  const save = (item: HomepageSectionSetting) => run(item.id, async () => {
    const d = drafts[item.id]; if (!d) return;
    if (!d.title.trim()) throw new Error('Give the section a title.');
    const kind = sectionKind(item);
    const ids = draftTags(d);
    const usesTags = d.settings.source === 'tag' || (kind === 'rail' && ids.length > 0);
    if (usesTags && ids.length === 0) throw new Error('Pick at least one tag for this section.');
    const settings = { ...d.settings, tagIds: usesTags ? ids : [], ...(kind === 'rail' && usesTags ? { source: 'tag' } : {}) };
    const tagId = usesTags ? ids[0] : null;
    await updateHomepageSectionSetting(item.id, { title: d.title.trim(), subtitle: d.subtitle.trim() || null, tagId, settings });
    setItems((prev) => prev.map((r) => r.id === item.id ? { ...r, title: d.title.trim(), subtitle: d.subtitle.trim() || null, tagId, settings } : r));
    setDrafts((prev) => ({ ...prev, [item.id]: { ...d, tagId: tagId || '', settings } }));
    setSaved(item.id);
  });
  const toggle = (item: HomepageSectionSetting) => run(item.id, async () => {
    await updateHomepageSectionSetting(item.id, { isVisible: !item.isVisible });
    setItems((prev) => prev.map((r) => r.id === item.id ? { ...r, isVisible: !r.isVisible } : r));
  });
  const remove = (item: HomepageSectionSetting) => {
    if (!window.confirm(`Remove the "${item.title}" section from the first page? You can add it again later.`)) return;
    void run(item.id, async () => { await deleteHomepageSection(item.id); setItems((prev) => prev.filter((r) => r.id !== item.id)); });
  };
  const move = (index: number, dir: -1 | 1) => {
    const j = index + dir; if (j < 0 || j >= items.length) return;
    const next = items.slice(); [next[index], next[j]] = [next[j], next[index]];
    setItems(next.map((r, i) => ({ ...r, sortOrder: i })));
    void run('order', () => reorderHomepageSections(next.map((r) => r.id)));
  };
  const add = () => run('add', async () => {
    const meta = SECTION_KINDS.find((k) => k.kind === newKind)!;
    const def = DEFAULTS[meta.kind];
    const created = await createHomepageSectionOfKind({ kind: meta.key, title: def.title, subtitle: def.subtitle || null, settings: def.settings });
    setItems((prev) => [...prev, created]);
    setDrafts((prev) => ({ ...prev, [created.id]: toDraft(created) }));
  });

  return (
    <div className="bg-white border rounded-2xl p-5 min-w-0">
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-base font-black uppercase text-gray-900">First page sections</h3>
          <p className="text-[11px] text-gray-500 font-semibold mt-0.5 max-w-xl">
            Shown sections appear on the store's first page, top to bottom in this order. The top one is the first thing shoppers see.
            Press Save on a section after changing it. Tags are set on products in Admin "Tags".
          </p>
        </div>
        <a href="/" target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border text-[11px] font-black uppercase tracking-wider text-gray-700 hover:bg-gray-50">
          <ExternalLink size={13} /> Open the first page
        </a>
      </div>

      {error && <div className="mb-3 bg-red-50 border border-red-200 text-red-700 text-xs font-bold rounded-lg p-3">{error}</div>}
      {!loading && shownCount === 0 && (
        <div className="mb-3 bg-amber-50 border border-amber-200 text-amber-800 text-xs font-bold rounded-lg p-3">
          No section is shown, so shoppers see the standard first page. Show at least one section to use your own layout.
        </div>
      )}

      {loading ? (
        <p className="text-center py-8 text-gray-400 font-bold uppercase text-xs">Loading…</p>
      ) : (
        <ol className="space-y-2">
          {items.map((item, index) => {
            const kind = sectionKind(item);
            const d = drafts[item.id] || toDraft(item);
            const isBusy = busy === item.id;
            return (
              <li key={item.id} className={`border rounded-xl p-3 min-w-0 ${item.isVisible ? '' : 'bg-gray-50 opacity-80'}`}>
                <div className="flex items-start gap-2 min-w-0">
                  <span className="mt-1 w-6 h-6 shrink-0 rounded-full bg-gray-900 text-white text-[11px] font-black grid place-items-center">{index + 1}</span>
                  <div className="flex-1 min-w-0 space-y-2">
                    <p className="text-[10px] font-black uppercase tracking-widest text-orange-600">{kind === 'unknown' ? 'Old section (not used)' : LABEL[kind]}</p>
                    {kind !== 'banner' && (
                      <>
                        <label className="block space-y-1">
                          <span className={small}>{kind === 'hero' ? 'Small line above the shoe name' : 'Title'}</span>
                          <input type="text" value={d.title} onChange={(e) => setDrafts((p) => ({ ...p, [item.id]: { ...d, title: e.target.value } }))} className={input} />
                        </label>
                        {kind !== 'hero' && (
                          <label className="block space-y-1">
                            <span className={small}>{kind === 'threeD' ? 'Text under the title' : 'Small line above the title'}</span>
                            <input type="text" value={d.subtitle} placeholder="Optional" onChange={(e) => setDrafts((p) => ({ ...p, [item.id]: { ...d, subtitle: e.target.value } }))} className={input} />
                          </label>
                        )}
                      </>
                    )}
                    {kind === 'banner' && <p className="text-[11px] text-gray-500 font-semibold">Shows the pictures from "Hero Banner Slideshow" above.</p>}
                    <SourceFields kind={kind} draft={d} setDraft={(nd) => setDrafts((p) => ({ ...p, [item.id]: nd }))} tags={tags} />
                  </div>
                  <div className="flex flex-col gap-1 shrink-0">
                    <button type="button" aria-label="Move up" disabled={index === 0 || busy === 'order'} onClick={() => move(index, -1)} className="p-1.5 rounded-lg border text-gray-500 hover:bg-gray-50 disabled:opacity-30"><ArrowUp size={13} /></button>
                    <button type="button" aria-label="Move down" disabled={index === items.length - 1 || busy === 'order'} onClick={() => move(index, 1)} className="p-1.5 rounded-lg border text-gray-500 hover:bg-gray-50 disabled:opacity-30"><ArrowDown size={13} /></button>
                  </div>
                </div>
                <div className="flex items-center justify-between gap-2 mt-2.5 flex-wrap pl-8">
                  <button type="button" disabled={isBusy} onClick={() => toggle(item)} className="inline-flex items-center gap-1.5 text-[10px] font-black uppercase tracking-wider text-gray-600">
                    {item.isVisible ? <Eye size={14} className="text-green-600" /> : <EyeOff size={14} className="text-gray-400" />}
                    {item.isVisible ? 'Shown' : 'Hidden'}
                  </button>
                  <div className="flex items-center gap-2">
                    {saved === item.id && <span className="text-[10px] font-black uppercase text-green-600">Saved</span>}
                    <button type="button" disabled={isBusy} onClick={() => save(item)} className="px-3 py-1.5 rounded-lg bg-gray-900 text-white text-[10px] font-black uppercase tracking-wider hover:bg-orange-600 disabled:opacity-50">{isBusy ? 'Saving…' : 'Save'}</button>
                    <button type="button" aria-label="Remove section" disabled={isBusy} onClick={() => remove(item)} className="p-1.5 rounded-lg border border-red-200 text-red-500 hover:bg-red-50 disabled:opacity-50"><Trash2 size={14} /></button>
                  </div>
                </div>
              </li>
            );
          })}
        </ol>
      )}

      <div className="mt-5 p-3 bg-gray-50 rounded-xl border border-gray-100 space-y-2">
        <p className={small}>Add a section at the bottom</p>
        <select value={newKind} onChange={(e) => setNewKind(e.target.value)} className={input}>
          {SECTION_KINDS.map((k) => <option key={k.kind} value={k.kind}>{k.label}: {k.about}</option>)}
        </select>
        <button type="button" disabled={busy === 'add'} onClick={() => void add()}
          className="inline-flex items-center gap-1.5 bg-black text-white px-4 py-2.5 rounded-lg font-black uppercase text-[11px] tracking-wider hover:bg-orange-600 disabled:opacity-50">
          <Plus size={14} /> {busy === 'add' ? 'Adding…' : 'Add section'}
        </button>
      </div>
    </div>
  );
}
