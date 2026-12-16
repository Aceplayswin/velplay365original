'use client';

// Layout + text fields shared by Home Banners and Promotions. Each item is
// either the image alone ("Full image") or a split card: image on one side,
// heading / description / button on the other.
//
// Layouts must match CARD_LAYOUTS in api/core/models.py; the preview mirrors
// web/src/themes/theme5/components/SplitBanner.jsx.

import { Image as ImageIcon } from 'lucide-react';
import { Field, Input, Textarea, ImageUploadField } from '@/components/admin/AdminShell';

export const LAYOUTS = [
  { value: 'image_left', label: 'Image left', hint: 'Text on the right' },
  { value: 'image_right', label: 'Image right', hint: 'Text on the left' },
  { value: 'poster', label: 'Full image', hint: 'Image only, no text' },
];

// New banners and promotions start as a split card, so text is part of the
// default flow rather than something to discover.
export const DEFAULT_LAYOUT = 'image_left';

export const isSplit = (layout) => layout === 'image_left' || layout === 'image_right';

export const layoutLabel = (layout) =>
  (LAYOUTS.find((l) => l.value === layout) ?? LAYOUTS.find((l) => l.value === 'poster')).label;

export const emptyCardFields = {
  title: '',
  image_url: '',
  link_url: '',
  layout: DEFAULT_LAYOUT,
  description: '',
  button_text: '',
};

// Form state for an existing row from the admin list endpoint.
export const cardFieldsFromRow = (r) => ({
  title: r.title || '',
  image_url: r.image_url || '',
  link_url: r.link_url || '',
  layout: r.layout || 'poster',
  description: r.description || '',
  button_text: r.button_text || '',
});

// Returns an error message, or null when the card fields can be saved.
export function validateCardFields(form, noun) {
  if (!form.image_url) return `A ${noun} image is required`;
  if (isSplit(form.layout) && !form.title.trim() && !form.description.trim()) {
    return 'Add a heading or description for the text side';
  }
  return null;
}

// Miniature of a layout: blue block = image, lines = text.
export function LayoutSchematic({ layout }) {
  const image = <span className="block h-full flex-1 rounded-sm bg-indigo-400/70" />;
  if (!isSplit(layout)) {
    return <span className="flex h-10 w-full">{image}</span>;
  }
  const text = (
    <span className="flex flex-1 flex-col justify-center gap-1 px-1">
      <span className="block h-1.5 w-4/5 rounded-full bg-amber-300/80" />
      <span className="block h-1 w-full rounded-full bg-slate-500" />
      <span className="block h-1 w-3/5 rounded-full bg-slate-500" />
      <span className="mt-0.5 block h-2 w-2/5 rounded-sm bg-amber-300/80" />
    </span>
  );
  return (
    <span className="flex h-10 w-full gap-1">
      {layout === 'image_left' ? (
        <>
          {image}
          {text}
        </>
      ) : (
        <>
          {text}
          {image}
        </>
      )}
    </span>
  );
}

function LayoutPicker({ value, onChange }) {
  return (
    <div role="radiogroup" aria-label="Layout" className="grid grid-cols-3 gap-2">
      {LAYOUTS.map((l) => {
        const selected = value === l.value;
        return (
          <button
            key={l.value}
            type="button"
            role="radio"
            aria-checked={selected}
            onClick={() => onChange(l.value)}
            className={`flex flex-col gap-2 rounded-lg border p-2.5 text-left transition ${
              selected
                ? 'border-indigo-500 bg-indigo-500/10 ring-2 ring-indigo-500/20'
                : 'border-slate-700 bg-slate-950 hover:border-slate-500'
            }`}
          >
            <LayoutSchematic layout={l.value} />
            <span>
              <span className={`block text-xs font-semibold ${selected ? 'text-white' : 'text-slate-300'}`}>
                {l.label}
              </span>
              <span className="block text-[11px] text-slate-500">{l.hint}</span>
            </span>
          </button>
        );
      })}
    </div>
  );
}

// Same proportions and colours as the theme5 SplitBanner at desktop width:
// 16:6 card, image 60% / text 40%, the whole image shown over a blurred fill.
function SplitPreview({ form }) {
  const imageRight = form.layout === 'image_right';
  const cta = form.link_url ? form.button_text.trim() || 'View offer' : null;
  return (
    <div className="overflow-hidden rounded-xl shadow-lg ring-1 ring-white/5">
      <div
        className={`grid aspect-[16/6] bg-[#101c33] ${
          imageRight ? 'grid-cols-[minmax(0,2fr)_minmax(0,3fr)]' : 'grid-cols-[minmax(0,3fr)_minmax(0,2fr)]'
        }`}
      >
        <div className={`relative overflow-hidden ${imageRight ? 'order-last' : ''}`}>
          {form.image_url ? (
            <>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={form.image_url}
                alt=""
                aria-hidden
                className="absolute inset-0 h-full w-full scale-110 object-cover opacity-60 blur-xl"
              />
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={form.image_url} alt="" className="absolute inset-0 h-full w-full object-contain" />
            </>
          ) : (
            <span className="absolute inset-0 grid place-items-center">
              <ImageIcon className="h-5 w-5 text-slate-500" />
            </span>
          )}
        </div>
        <div className="flex min-w-0 flex-col justify-center gap-1.5 bg-[linear-gradient(135deg,#101c33_0%,#1b2a4d_100%)] px-4 py-3">
          <span className="block h-0.5 w-6 rounded-full bg-[#f5c518]" />
          <p className="line-clamp-2 text-sm font-black leading-tight text-[#f5c518]">
            {form.title || <span className="text-white/25">Heading</span>}
          </p>
          {form.description ? (
            <p className="line-clamp-3 whitespace-pre-line text-[11px] leading-snug text-white/80">
              {form.description}
            </p>
          ) : (
            <p className="text-[11px] text-white/25">Description</p>
          )}
          {cta && (
            <span className="mt-0.5 self-start rounded-md bg-[#f5c518] px-2.5 py-1 text-[9px] font-black uppercase tracking-widest text-[#101c33]">
              {cta}
            </span>
          )}
        </div>
      </div>
    </div>
  );
}

const sectionLabel = 'mb-1.5 block text-xs font-semibold uppercase tracking-wider text-slate-500';

// Layout picker, image, heading/description, link and button text, plus a live
// preview for split layouts. `noun` is "banner" or "promotion".
export function CardFormFields({ form, setForm, noun, imageId, imagePlaceholder, linkLabel }) {
  const split = isSplit(form.layout);
  const set = (patch) => setForm({ ...form, ...patch });

  return (
    <>
      <div>
        <span className={sectionLabel}>Layout</span>
        <LayoutPicker value={form.layout} onChange={(layout) => set({ layout })} />
      </div>

      <ImageUploadField
        id={imageId}
        label={`${noun[0].toUpperCase()}${noun.slice(1)} image`}
        value={form.image_url}
        onChange={(url) => set({ image_url: url })}
        placeholder={imagePlaceholder}
      />
      {split && (
        <p className="-mt-2 text-xs text-slate-500">
          The whole image is always shown, never cropped. Best fit: 1200×750 (16:10). A wider image
          gets a soft blurred fill above and below it.
        </p>
      )}

      {split ? (
        <>
          <Field label="Heading">
            <Input
              value={form.title}
              onChange={(e) => set({ title: e.target.value })}
              placeholder="e.g. 100% first deposit bonus up to ₹20,000"
              maxLength={150}
            />
          </Field>
          <Field label="Description" hint="Line breaks are kept.">
            <Textarea
              rows={3}
              value={form.description}
              onChange={(e) => set({ description: e.target.value })}
              placeholder="e.g. Double your first deposit. Minimum deposit ₹500, 10x wagering."
            />
          </Field>
        </>
      ) : (
        <Field label="Title (internal label, optional)">
          <Input
            value={form.title}
            onChange={(e) => set({ title: e.target.value })}
            placeholder="e.g. Weekend cashback"
          />
        </Field>
      )}

      <Field label={linkLabel}>
        <Input
          value={form.link_url}
          onChange={(e) => set({ link_url: e.target.value })}
          placeholder="/register or https://…"
        />
      </Field>

      {split && (
        <Field
          label="Button text"
          hint={
            form.link_url
              ? 'Leave blank to show “View offer”.'
              : 'The button only shows when a Link URL is set.'
          }
        >
          <Input
            value={form.button_text}
            onChange={(e) => set({ button_text: e.target.value })}
            placeholder="View offer"
            maxLength={60}
          />
        </Field>
      )}

      {split && (
        <div>
          <span className={sectionLabel}>Preview</span>
          <SplitPreview form={form} />
          <p className="mt-1.5 text-xs text-slate-500">
            On phones the card stacks: image on top, text below.
          </p>
        </div>
      )}
    </>
  );
}

// "Layout" column for the admin lists, filterable by layout.
export const layoutColumn = {
  key: 'layout',
  label: 'Layout',
  render: (r) => (
    <span className="inline-flex items-center gap-2 text-xs text-slate-300">
      <span className="w-10">
        <LayoutSchematic layout={r.layout} />
      </span>
      {layoutLabel(r.layout)}
    </span>
  ),
  filter: 'select',
  filterAccessor: (r) => r.layout || 'poster',
  filterOptions: LAYOUTS.map((l) => ({ value: l.value, label: l.label })),
};
