import { ArrowRight } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../auth';
import { gsap, useGSAP } from '../lib/motion';
import '../landing.css';

/*
 * Landing page for the Flight Scheduling and Resource Allocation System.
 * Two screens: a hero whose headline decodes like a split-flap departures board over a daytime sky,
 * and a closing call to action that rises in on scroll. Floating glass nav, staggered entrance.
 * All motion is one-shot and falls back to the final state under prefers-reduced-motion.
 */

// Light theme: an open daytime sky, served locally as optimised WebP (56 KB desktop / 21 KB mobile).
const SKY_SRCSET = '/media/sky-1280.webp 1280w, /media/sky-2560.webp 2560w';

const reduced = () => typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/* ------------------------------------------------------------------ split-flap decode */

const GLYPHS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789:-/';

function Decode({ text, delay = 0, className }: { text: string; delay?: number; className?: string }) {
  const [out, setOut] = useState(text);
  useEffect(() => {
    if (reduced()) return;
    setOut('');
    let id = 0;
    const t = window.setTimeout(() => {
      let pos = 0;
      id = window.setInterval(() => {
        pos += 0.5;
        const shown = Math.floor(pos);
        let s = '';
        for (let i = 0; i < text.length; i++) {
          if (i >= shown + 3) break;
          const c = text[i];
          s += c === ' ' || c === '.' ? c : i < shown ? c : GLYPHS[(Math.random() * GLYPHS.length) | 0];
        }
        setOut(s);
        if (shown >= text.length) {
          window.clearInterval(id);
          setOut(text);
        }
      }, 25);
    }, delay);
    return () => {
      window.clearTimeout(t);
      window.clearInterval(id);
    };
  }, [text, delay]);
  return (
    <span className={className} style={{ minWidth: `${text.length}ch` }} aria-hidden>
      {out || ' '}
    </span>
  );
}

/* ------------------------------------------------------------------ page */

export default function LandingPage() {
  const { user } = useAuth();
  const root = useRef<HTMLDivElement>(null);
  const sky = useRef<HTMLImageElement>(null);
  const [scrolled, setScrolled] = useState(false);
  const consoleHref = user ? '/console' : '/login';

  // Sky settles in (scale 1.06 -> 1) once decoded; cached images resolve immediately.
  useEffect(() => {
    const img = sky.current;
    if (!img) return;
    const ready = () => img.classList.add('is-ready');
    if (img.complete) ready();
    else img.addEventListener('load', ready, { once: true });
  }, []);

  useEffect(() => {
    const on = () => setScrolled(window.scrollY > 80);
    on();
    window.addEventListener('scroll', on, { passive: true });
    return () => window.removeEventListener('scroll', on);
  }, []);

  useGSAP(
    () => {
      const mm = gsap.matchMedia();
      mm.add('(prefers-reduced-motion: no-preference)', () => {
        const ease = 'expo.out';
        gsap.from('.fs-nav-inner', { y: -24, opacity: 0, duration: 0.9, ease });
        gsap.from('[data-rise]', { y: 26, opacity: 0, filter: 'blur(8px)', duration: 0.9, ease, stagger: 0.12, delay: 0.25, clearProps: 'filter' });

        // One-shot reveals below the fold.
        gsap.utils.toArray<HTMLElement>('[data-reveal]').forEach((section) => {
          const items = gsap.utils.toArray<HTMLElement>('[data-item]', section);
          gsap.from(items.length ? items : section, {
            y: 28,
            opacity: 0,
            duration: 0.8,
            ease: 'power3.out',
            stagger: 0.09,
            scrollTrigger: { trigger: section, start: 'top 82%', once: true },
          });
        });
      });
      return () => mm.revert();
    },
    { scope: root },
  );

  return (
    <div className="fs" ref={root}>
      <a href="#main" className="skip-link">
        Skip to content
      </a>

      {/* ---------------------------------------------------------- nav */}
      <header className={`fs-nav${scrolled ? ' is-scrolled' : ''}`}>
        <div className="fs-nav-inner">
          <Link to="/" className="fs-brand" aria-label="Flight Scheduling and Resource Allocation System, home">
            <BrandMark />
            <span>
              FSRA<sup>System</sup>
            </span>
          </Link>
          <Link to={consoleHref} className="fs-pill fs-pill-sm">
            {user ? 'Open console' : 'Sign in'}
          </Link>
        </div>
      </header>

      <main id="main">
        {/* ---------------------------------------------------------- hero */}
        <section className="fs-hero" aria-labelledby="hero-title">
          <img
            ref={sky}
            className="fs-hero-media"
            srcSet={SKY_SRCSET}
            sizes="100vw"
            src="/media/sky-2560.webp"
            alt=""
            {...{ fetchpriority: 'high' }}
            decoding="async"
          />
          <div className="fs-hero-scrim" aria-hidden />

          <div className="fs-wrap fs-hero-content">
            <p className="fs-eyebrow" data-rise>
              <span className="fs-live" aria-hidden /> Runway slot planning &amp; re-planning
            </p>
            <h1 id="hero-title" className="fs-h1">
              <span className="sr-only">Flight scheduling and resource allocation</span>
              <Decode text="FLIGHT SCHEDULING" delay={350} className="fs-h1-line" />
              <Decode text="AND RESOURCE ALLOCATION." delay={800} className="fs-h1-line fs-h1-dim" />
            </h1>
            <p className="fs-sub" data-rise>
              Build the arrival plan across every runway and time slot, then re-plan the moment capacity drops, with every
              schedule verified against your operating rules.
            </p>
            <div className="fs-ctas" data-rise>
              <Link to={consoleHref} className="fs-pill fs-pill-lg">
                {user ? 'Open console' : 'Get started'}
                <span className="fs-pill-chip" aria-hidden>
                  <ArrowRight size={16} />
                </span>
              </Link>
            </div>
          </div>

          <div className="fs-wrap fs-strip" data-rise>
            <span>Runways</span>
            <i aria-hidden>/</i>
            <span>Time slots</span>
            <i aria-hidden>/</i>
            <span>Capacity events</span>
            <i aria-hidden>/</i>
            <span>Fair re-planning</span>
            <i aria-hidden>/</i>
            <span>Verification</span>
          </div>
        </section>

        {/* ---------------------------------------------------------- closing CTA */}
        <section className="fs-final" data-reveal>
          <div className="fs-final-frame">
            <img className="fs-final-media" srcSet={SKY_SRCSET} sizes="100vw" src="/media/sky-2560.webp" alt="" loading="lazy" decoding="async" />
            <div className="fs-final-scrim" aria-hidden />
            <div className="fs-final-content">
              <h2 data-item>Your arrival day, under control.</h2>
              <p data-item>Sign in to the console and run your first plan.</p>
              <div className="fs-ctas fs-ctas-center" data-item>
                <Link to={consoleHref} className="fs-pill fs-pill-lg">
                  {user ? 'Open console' : 'Get started'}
                  <span className="fs-pill-chip" aria-hidden>
                    <ArrowRight size={16} />
                  </span>
                </Link>
              </div>
            </div>
          </div>
        </section>
      </main>

      <footer className="fs-footer">
        <div className="fs-wrap fs-footer-row">
          <Link to="/" className="fs-brand" aria-label="Home">
            <BrandMark />
            <span>Flight Scheduling &amp; Resource Allocation System</span>
          </Link>
          <nav aria-label="Footer" className="fs-footer-links">
            <Link to={consoleHref}>{user ? 'Console' : 'Sign in'}</Link>
          </nav>
        </div>
        <div className="fs-wrap fs-footer-row fs-footer-fine">
          <span>© {new Date().getFullYear()} FSRA System</span>
          <span>Scenarios use simulated schedules.</span>
        </div>
      </footer>
    </div>
  );
}

/* ------------------------------------------------------------------ pieces */

function BrandMark() {
  // Two converging approach paths meeting a runway bar.
  return (
    <svg className="fs-mark" viewBox="0 0 32 32" aria-hidden>
      <path d="M4 6 C 12 8, 15 15, 16 24" stroke="currentColor" strokeWidth="2.4" fill="none" strokeLinecap="round" />
      <path d="M28 6 C 20 8, 17 15, 16 24" stroke="currentColor" strokeWidth="2.4" fill="none" strokeLinecap="round" opacity=".55" />
      <rect x="9" y="25.5" width="14" height="2.6" rx="1.3" fill="#f5b544" />
    </svg>
  );
}
