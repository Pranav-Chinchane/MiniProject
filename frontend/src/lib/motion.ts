import { useGSAP } from '@gsap/react';
import gsap from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import type { RefObject } from 'react';

gsap.registerPlugin(useGSAP, ScrollTrigger);

export { gsap, ScrollTrigger, useGSAP };

const MOTION_OK = '(prefers-reduced-motion: no-preference)';

/**
 * Calm entrance for data screens: children marked [data-enter] fade and rise once on load.
 * ui-ux-pro-max: power2.out, no overshoot on informational UI, at most ~8 staggered items,
 * and nothing moves under reduced motion (content is simply shown).
 */
export function useEntrance(scope: RefObject<HTMLElement>, deps: unknown[] = []) {
  useGSAP(
    () => {
      const mm = gsap.matchMedia();
      mm.add(MOTION_OK, () => {
        const items = gsap.utils.toArray<HTMLElement>('[data-enter]', scope.current);
        if (!items.length) return;
        gsap.from(items.slice(0, 8), { opacity: 0, y: 14, duration: 0.45, stagger: 0.06, ease: 'power2.out', clearProps: 'all' });
      });
      return () => mm.revert();
    },
    { scope, dependencies: deps },
  );
}

/** Scroll reveal (skill preset "Scroll Reveal", Standard tier), scoped to each [data-reveal] section. */
export function useScrollReveal(scope: RefObject<HTMLElement>) {
  useGSAP(
    () => {
      const mm = gsap.matchMedia();
      mm.add(MOTION_OK, () => {
        gsap.utils.toArray<HTMLElement>('[data-reveal]', scope.current).forEach((section) => {
          const kids = gsap.utils.toArray<HTMLElement>('[data-reveal-item]', section).slice(0, 8);
          gsap.from(kids.length ? kids : section, {
            opacity: 0,
            y: 24,
            duration: 0.55,
            stagger: 0.08,
            ease: 'power2.out',
            scrollTrigger: { trigger: section, start: 'top 85%', once: true },
          });
        });
      });
      return () => mm.revert();
    },
    { scope },
  );
}

export const motionOK = () => typeof window !== 'undefined' && window.matchMedia(MOTION_OK).matches;
