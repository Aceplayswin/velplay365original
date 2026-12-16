'use client';

// Theme5 split card: the admin's image on one side, heading / description /
// button on the other. Used by home hero slides (HeroCarousel) and the
// /promotions cards (PromotionCard). The admin picks the layout per item in
// admin Home Banners / Promotions:
//   poster       image only — not drawn here, callers keep their own look
//   image_left   image left, text right
//   image_right  image right, text left
//
// Desktop: one 16:6 row, image 60% / text 40%. Phones: image on top, text
// below. The whole image is always shown (object-contain) over a blurred copy
// of itself, so artwork with text baked in is never cropped.

import Link from 'next/link';

export const isSplitLayout = (layout) => layout === 'image_left' || layout === 'image_right';

// Wraps a card in the right kind of link: none, in-app <Link>, or a new tab
// for absolute URLs. `tabIndex` lets a carousel take hidden slides out of the
// tab order.
export function CardLink({ href, className = '', tabIndex, children }) {
  if (!href) return <div className={className}>{children}</div>;
  if (/^https?:\/\//i.test(href)) {
    return (
      <a href={href} target="_blank" rel="noreferrer" className={className} tabIndex={tabIndex}>
        {children}
      </a>
    );
  }
  return (
    <Link href={href} className={className} tabIndex={tabIndex}>
      {children}
    </Link>
  );
}

export default function SplitBanner({ item, variant = 'card', className = '' }) {
  const imageRight = item.layout === 'image_right';
  const hero = variant === 'hero';
  const cta = item.link_url ? item.button_text || 'View offer' : null;

  return (
    <div
      className={`grid bg-[var(--t5-navy)] md:aspect-[16/6] ${
        imageRight
          ? 'md:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]'
          : 'md:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]'
      } ${className}`}
    >
      <div
        className={`relative aspect-[16/9] overflow-hidden md:aspect-auto ${
          imageRight ? 'md:order-last' : ''
        }`}
      >
        {/* Blurred fill behind the image, so a picture whose shape differs
            from its box never shows hard empty bars. */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={item.image_url}
          alt=""
          aria-hidden
          draggable={false}
          className="absolute inset-0 h-full w-full scale-110 object-cover opacity-60 blur-2xl"
        />
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={item.image_url}
          alt={item.title || 'Promotion'}
          draggable={false}
          loading={hero ? 'eager' : 'lazy'}
          className="absolute inset-0 h-full w-full object-contain transition duration-500 group-hover:scale-[1.02]"
        />
      </div>

      <div
        className={`flex min-w-0 flex-col justify-center gap-2.5 bg-[linear-gradient(135deg,var(--t5-navy)_0%,#1b2a4d_100%)] ${
          // Hero: room for the carousel's dots below and its arrows at the sides.
          hero ? 'px-6 pb-10 pt-5 md:px-14 md:py-8' : 'p-5 sm:p-7'
        }`}
      >
        <span aria-hidden className="block h-1 w-10 rounded-full bg-[var(--t5-gold)]" />
        {item.title && (
          <h2 className="line-clamp-3 font-display text-xl font-black leading-tight text-[var(--t5-gold)] sm:text-2xl lg:text-3xl">
            {item.title}
          </h2>
        )}
        {item.description && (
          <p className="line-clamp-4 whitespace-pre-line text-sm leading-relaxed text-white/80">
            {item.description}
          </p>
        )}
        {cta && (
          <span className="mt-1.5 inline-flex self-start rounded-lg bg-[var(--t5-gold)] px-6 py-2.5 text-xs font-black uppercase tracking-widest text-[var(--t5-navy)] shadow-[0_8px_20px_-10px_rgba(245,197,24,0.8)] transition group-hover:brightness-110 sm:text-sm">
            {cta}
          </span>
        )}
      </div>
    </div>
  );
}
