'use client';

// Theme5 home hero carousel for the banners from admin Home Banners. Each
// banner is either a full image (as before) or a split slide — image one
// side, heading / description / button the other (SplitBanner).
//
// Theme5's own carousel rather than the shared BannerCarousel: split slides
// are taller than 16:6 on phones (image on top, text below), so slides are
// stacked in one grid cell and the carousel takes the tallest slide's height,
// instead of absolutely positioning them inside a fixed 16:6 box.

import { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import SplitBanner, { CardLink, isSplitLayout } from './SplitBanner';

const AUTOPLAY_MS = 5000;
const SWIPE_PX = 40;

function PosterSlide({ banner }) {
  // Same 16:6 cover image as the shared carousel. Centred on navy so it still
  // looks deliberate when a taller split slide sets the carousel's height.
  return (
    <div className="flex h-full items-center bg-[var(--t5-navy)]">
      <div className="relative aspect-[16/6] w-full">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={banner.image_url}
          alt={banner.title || ''}
          loading="eager"
          draggable={false}
          className="absolute inset-0 h-full w-full object-cover"
        />
      </div>
    </div>
  );
}

export default function HeroCarousel({ banners, className = '' }) {
  const [index, setIndex] = useState(0);
  const count = banners?.length ?? 0;

  const go = useCallback((dir) => setIndex((i) => (i + dir + count) % count), [count]);

  // Keep the active index valid if the banner list shrinks.
  useEffect(() => {
    if (index >= count) setIndex(0);
  }, [count, index]);

  // Autoplay, paused while the pointer or keyboard focus is inside, and off
  // entirely for visitors who ask for reduced motion.
  const paused = useRef(false);
  useEffect(() => {
    if (count <= 1) return undefined;
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return undefined;
    const id = setInterval(() => {
      if (!paused.current) setIndex((i) => (i + 1) % count);
    }, AUTOPLAY_MS);
    return () => clearInterval(id);
  }, [count]);

  // Horizontal swipe on touch screens (the arrows are hidden on phones).
  const touchX = useRef(null);
  const onTouchStart = (e) => {
    touchX.current = e.touches[0]?.clientX ?? null;
    paused.current = true;
  };
  const onTouchEnd = (e) => {
    const start = touchX.current;
    touchX.current = null;
    paused.current = false;
    const end = e.changedTouches[0]?.clientX;
    if (start == null || end == null || count <= 1) return;
    const dx = end - start;
    if (Math.abs(dx) >= SWIPE_PX) go(dx < 0 ? 1 : -1);
  };

  if (count === 0) return null;

  return (
    <section
      className={`relative overflow-hidden rounded-xl bg-[var(--t5-navy)] shadow-sm ${className}`}
      aria-roledescription="carousel"
      aria-label="Featured offers"
      onMouseEnter={() => { paused.current = true; }}
      onMouseLeave={() => { paused.current = false; }}
      onFocus={() => { paused.current = true; }}
      onBlur={() => { paused.current = false; }}
      onTouchStart={onTouchStart}
      onTouchEnd={onTouchEnd}
    >
      <div className="grid">
        {banners.map((banner, i) => {
          const active = i === index;
          return (
            <div
              key={banner.id ?? i}
              role="group"
              aria-roledescription="slide"
              aria-label={`${i + 1} of ${count}`}
              aria-hidden={!active}
              className={`col-start-1 row-start-1 transition-opacity duration-700 ${
                active ? 'z-10 opacity-100' : 'pointer-events-none opacity-0'
              }`}
            >
              <CardLink
                href={banner.link_url}
                tabIndex={active ? undefined : -1}
                className="group block h-full"
              >
                {isSplitLayout(banner.layout) ? (
                  <SplitBanner item={banner} variant="hero" className="h-full" />
                ) : (
                  <PosterSlide banner={banner} />
                )}
              </CardLink>
            </div>
          );
        })}
      </div>

      {count > 1 && (
        <>
          <button
            type="button"
            onClick={() => go(-1)}
            aria-label="Previous banner"
            className="absolute left-3 top-1/2 z-20 hidden h-9 w-9 -translate-y-1/2 place-items-center rounded-full bg-black/40 text-white backdrop-blur transition hover:bg-black/60 md:grid"
          >
            <ChevronLeft className="h-5 w-5" />
          </button>
          <button
            type="button"
            onClick={() => go(1)}
            aria-label="Next banner"
            className="absolute right-3 top-1/2 z-20 hidden h-9 w-9 -translate-y-1/2 place-items-center rounded-full bg-black/40 text-white backdrop-blur transition hover:bg-black/60 md:grid"
          >
            <ChevronRight className="h-5 w-5" />
          </button>

          <div className="absolute bottom-3 left-1/2 z-20 flex -translate-x-1/2 gap-1.5">
            {banners.map((_, i) => (
              <button
                key={i}
                type="button"
                onClick={() => setIndex(i)}
                aria-label={`Go to banner ${i + 1}`}
                aria-current={i === index ? 'true' : undefined}
                className={`h-1.5 rounded-full transition-all ${
                  i === index ? 'w-5 bg-white' : 'w-1.5 bg-white/50 hover:bg-white/80'
                }`}
              />
            ))}
          </div>
        </>
      )}
    </section>
  );
}
