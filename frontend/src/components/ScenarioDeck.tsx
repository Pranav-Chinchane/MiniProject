import { ArrowUpRight, Play, Trash2, X } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { Link } from 'react-router-dom';
import type { ScenarioSummary } from '../api/types';
import { dateTime, hhmm, num, pct } from '../lib/format';
import { gsap, motionOK } from '../lib/motion';

/*
 * Scenario deck: every scenario is a card in one overlapping row. Only a slice of each card shows;
 * hovering or focusing a card opens it to full width and pushes its neighbours aside. Clicking it
 * grows the card into a centred spotlight with the details and actions, and Close shrinks it back
 * into its place in the row.
 */

const CARD_W = 320; // width of the open card in the row
const GAP = 14; // space either side of the open card
const MAX_SLICE = 64;
const MIN_SLICE = 20;

/** Muted tints so the row reads as one set; the hue only tells neighbours apart. */
const HUES = [222, 32, 168, 352, 262, 140, 12, 198];
const hueOf = (id: number) => HUES[(id - 1) % HUES.length];

function peakOf(s: ScenarioSummary) {
  const v = s.hourly_arrivals ?? [];
  if (!v.length) return null;
  const max = Math.max(...v);
  const i = v.indexOf(max);
  return { i, max, hour: Math.floor(s.day_start / 60) + i };
}

/** The card's picture: the arrival profile drawn as tall bars on a tinted ground. */
function Face({ s, big = false }: { s: ScenarioSummary; big?: boolean }) {
  const values = s.hourly_arrivals ?? [];
  const max = Math.max(1, ...values);
  const peak = peakOf(s);
  return (
    <div className="deck-face" aria-hidden>
      <span className="deck-tab">
        SC-{String(s.scenario_id).padStart(3, '0')} · seed {s.seed}
      </span>
      <div className="deck-bars">
        {values.map((v, i) => (
          <span key={i} className={i === peak?.i ? 'peak' : undefined} style={{ height: `${Math.max(3, (v / max) * 100)}%` }} />
        ))}
      </div>
      {big && (
        <div className="deck-axis">
          <span>{hhmm(s.day_start)}</span>
          {peak && <span>Peak {String(peak.hour).padStart(2, '0')}:00 · {peak.max}/h</span>}
          <span>{hhmm(s.day_end)}</span>
        </div>
      )}
    </div>
  );
}

export function ScenarioDeck({ items, canEdit, onDelete }: { items: ScenarioSummary[]; canEdit: boolean; onDelete: (s: ScenarioSummary) => void }) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const leafRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const [width, setWidth] = useState(0);
  const [active, setActive] = useState(0);
  const [openId, setOpenId] = useState<number | null>(null);
  const lastPointer = useRef('mouse');

  useLayoutEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setWidth(e.contentRect.width));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // keep the open card in range when the list is filtered or a scenario is deleted
  useEffect(() => {
    if (active > items.length - 1) setActive(Math.max(0, items.length - 1));
  }, [items.length, active]);

  const n = items.length;
  const slice = n > 1 ? Math.min(MAX_SLICE, Math.max(MIN_SLICE, Math.floor((width - CARD_W - GAP * 2) / (n - 1)))) : 0;
  const open = items.find((s) => s.scenario_id === openId) ?? null;

  // scroll the open card into view when the row is wider than the screen
  useEffect(() => {
    leafRefs.current[active]?.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: motionOK() ? 'smooth' : 'auto' });
  }, [active]);

  function onKey(e: KeyboardEvent) {
    const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    const jump = e.key === 'Home' ? 0 : e.key === 'End' ? n - 1 : null;
    if (!step && jump === null) return;
    e.preventDefault();
    const next = jump ?? Math.min(n - 1, Math.max(0, active + step));
    setActive(next);
    leafRefs.current[next]?.focus();
  }

  return (
    <>
      <div ref={wrapRef} className={`deck${open ? ' is-away' : ''}`} role="group" aria-label="Scenarios. Use the arrow keys to move along the row." onKeyDown={onKey}>
        <div className="deck-row">
          {items.map((s, i) => {
            const on = i === active;
            return (
              <button
                key={s.scenario_id}
                ref={(el) => (leafRefs.current[i] = el)}
                type="button"
                className={`deck-leaf${on ? ' on' : ''}${s.scenario_id === openId ? ' lifted' : ''}`}
                style={{ '--w': `${on || n === 1 ? CARD_W : slice}px`, '--gap': on && n > 1 ? `${GAP}px` : '0px', '--h': hueOf(s.scenario_id) } as CSSProperties}
                tabIndex={on ? 0 : -1}
                aria-haspopup="dialog"
                aria-label={`Scenario ${s.scenario_id}: ${s.n_flights} arrivals, ${s.n_airlines} airlines, ${s.n_runways} runways. Show details.`}
                onPointerEnter={(e) => e.pointerType === 'mouse' && setActive(i)}
                onFocus={() => setActive(i)}
                onPointerDown={(e) => (lastPointer.current = e.pointerType)}
                onClick={() => {
                  // on touch the first tap only opens the slice; a second tap shows the details
                  if (!on && lastPointer.current === 'touch') {
                    setActive(i);
                    return;
                  }
                  setActive(i);
                  setOpenId(s.scenario_id);
                }}
              >
                <span className="deck-card">
                  <Face s={s} />
                  <span className="deck-info">
                    <span className="deck-title">
                      Scenario #{s.scenario_id}
                      {s.identical_to !== null && <span className="badge info">Twin of #{s.identical_to}</span>}
                    </span>
                    <span className="deck-meta">{dateTime(s.created_at)}</span>
                    <span className="deck-chips">
                      <span className="chip-stat">
                        <b>{s.n_flights}</b> arrivals
                      </span>
                      <span className="chip-stat">
                        <b>{s.n_runways}</b> runways
                      </span>
                      <span className="chip-stat">
                        <b>{s.event_count}</b> events
                      </span>
                    </span>
                  </span>
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {open && (
        <Spotlight
          s={open}
          canEdit={canEdit}
          source={() => leafRefs.current[items.indexOf(open)] ?? null}
          onDelete={() => onDelete(open)}
          onClosed={() => setOpenId(null)}
        />
      )}
    </>
  );
}

function Spotlight({
  s,
  canEdit,
  source,
  onDelete,
  onClosed,
}: {
  s: ScenarioSummary;
  canEdit: boolean;
  source: () => HTMLElement | null;
  onDelete: () => void;
  onClosed: () => void;
}) {
  const panelRef = useRef<HTMLDivElement>(null);
  const scrimRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const closing = useRef(false);

  const target = () => {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const w = Math.min(820, vw - 32);
    const h = Math.min(vw < 700 ? 660 : 540, vh - 32);
    return { left: (vw - w) / 2, top: (vh - h) / 2, width: w, height: h };
  };
  const rectOf = (el: HTMLElement | null) => {
    const r = el?.getBoundingClientRect();
    return r ? { left: r.left, top: r.top, width: r.width, height: r.height } : null;
  };

  useLayoutEffect(() => {
    const panel = panelRef.current!;
    const from = rectOf(source());
    const to = target();
    const root = document.documentElement;
    const prevOverflow = root.style.overflow;
    root.style.overflow = 'hidden';
    closeRef.current?.focus({ preventScroll: true });

    // explicit from→to values and a context that is reverted on cleanup, so React's
    // double-invoked effects in development cannot leave the content half faded
    const ctx = gsap.context(() => {
      if (!motionOK() || !from) {
        gsap.set(panel, to);
        return;
      }
      gsap
        .timeline()
        .fromTo(scrimRef.current, { opacity: 0 }, { opacity: 1, duration: 0.35, ease: 'power2.out' }, 0)
        .fromTo(panel, { ...from, borderRadius: 18 }, { ...to, borderRadius: 24, duration: 0.6, ease: 'power3.inOut' }, 0)
        .fromTo(
          panel.querySelectorAll('[data-spot-in]'),
          { opacity: 0, y: 12 },
          { opacity: 1, y: 0, duration: 0.35, stagger: 0.05, ease: 'power2.out' },
          0.38,
        );
    }, panel);
    const onResize = () => !closing.current && gsap.set(panel, target());
    window.addEventListener('resize', onResize);
    return () => {
      ctx.kill();
      window.removeEventListener('resize', onResize);
      root.style.overflow = prevOverflow;
    };
    // run once per opened scenario
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [s.scenario_id]);

  function close() {
    if (closing.current) return;
    closing.current = true;
    const panel = panelRef.current!;
    const leaf = source();
    const to = rectOf(leaf);
    const done = () => {
      onClosed();
      // wait for the card to become visible again before giving it focus back
      requestAnimationFrame(() => leaf?.focus({ preventScroll: true }));
    };
    if (!motionOK() || !to) return done();
    gsap
      .timeline({ onComplete: done })
      .to(panel.querySelectorAll('[data-spot-in]'), { opacity: 0, duration: 0.18, ease: 'power1.in' }, 0)
      .to(panel, { ...to, borderRadius: 18, duration: 0.55, ease: 'power3.inOut' }, 0.08)
      .to(scrimRef.current, { opacity: 0, duration: 0.4, ease: 'power2.in' }, 0.15);
  }

  function trap(e: KeyboardEvent) {
    if (e.key === 'Escape') {
      e.stopPropagation();
      close();
      return;
    }
    if (e.key !== 'Tab') return;
    const f = panelRef.current!.querySelectorAll<HTMLElement>('a[href], button:not([disabled])');
    if (!f.length) return;
    const first = f[0];
    const last = f[f.length - 1];
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  }

  const peak = peakOf(s);
  const stats: [string, string][] = [
    ['Arrivals', num(s.n_flights)],
    ['Passengers', num(s.total_passengers ?? 0)],
    ['Airlines', String(s.n_airlines)],
    ['Runways', String(s.n_runways)],
    ['Load factor', pct(s.load_factor * 100, 0)],
    ['Historic slots', pct(s.historic_share * 100, 0)],
    ['Time bin', `${s.bin_minutes} min`],
    ['Busiest hour', peak ? `${String(peak.hour).padStart(2, '0')}:00` : '—'],
  ];

  return createPortal(
    <div className="spot-layer" onKeyDown={trap}>
      <div ref={scrimRef} className="spot-scrim" onClick={close} />
      <div
        ref={panelRef}
        className="spot-panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby="spot-title"
        style={{ '--h': hueOf(s.scenario_id) } as CSSProperties}
      >
        <Face s={s} big />
        <div className="spot-body">
          <div className="spot-head" data-spot-in>
            <div>
              <h2 id="spot-title">Scenario #{s.scenario_id}</h2>
              <p className="small muted">
                {dateTime(s.created_at)} · {hhmm(s.day_start)}–{hhmm(s.day_end)} · seed <span className="mono">{s.seed}</span> · hash{' '}
                <span className="mono">{s.dataset_hash.slice(0, 8)}</span>
              </p>
            </div>
            <button ref={closeRef} type="button" className="btn sm" onClick={close}>
              <X size={15} aria-hidden /> Close
            </button>
          </div>

          <dl className="spot-stats" data-spot-in>
            {stats.map(([k, v]) => (
              <div key={k}>
                <dt>{k}</dt>
                <dd>{v}</dd>
              </div>
            ))}
          </dl>

          <div className="spot-foot" data-spot-in>
            <div className="sc-counts">
              <span>
                <b>{s.event_count}</b> disruption event{s.event_count === 1 ? '' : 's'}
              </span>
              <span>
                <b>{s.run_count}</b> stored run{s.run_count === 1 ? '' : 's'}
              </span>
              {s.identical_to !== null && <span className="badge info">Same data as #{s.identical_to}</span>}
            </div>
            <div className="actions">
              {canEdit && (
                <button type="button" className="btn sm danger" onClick={onDelete} aria-label={`Delete scenario ${s.scenario_id}`}>
                  <Trash2 size={14} aria-hidden />
                </button>
              )}
              {canEdit && (
                <Link className="btn sm" to={`/runs/new?scenario=${s.scenario_id}`}>
                  <Play size={14} aria-hidden /> Run
                </Link>
              )}
              <Link className="btn sm primary" to={`/scenarios/${s.scenario_id}`}>
                Open scenario <ArrowUpRight size={14} aria-hidden />
              </Link>
            </div>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
