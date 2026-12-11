import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import { hhmm } from '../lib/format';

const reduced = () => typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Counts from 0 to `value` once (1.2 s ease-out); shows the final value immediately under reduced motion. */
export function useCountUp(value: number, decimals = 0): string {
  const [shown, setShown] = useState(reduced() ? value : 0);
  const from = useRef(0);
  useEffect(() => {
    if (reduced()) {
      setShown(value);
      return;
    }
    const start = performance.now();
    const a = from.current;
    let raf = 0;
    const tick = (t: number) => {
      const k = Math.min(1, (t - start) / 1200);
      const eased = 1 - Math.pow(1 - k, 3);
      setShown(a + (value - a) * eased);
      if (k < 1) raf = requestAnimationFrame(tick);
      else from.current = value;
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [value]);
  return shown.toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
}

/* ------------------------------------------------------------------ page hero */

export function PageHero({
  eyebrow,
  title,
  sub,
  actions,
  children,
}: {
  eyebrow: string;
  title: string;
  sub?: ReactNode;
  actions?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <section className="hero-band">
      <div className="hero-band-top">
        <div>
          <p className="eyebrow">{eyebrow}</p>
          <h1>{title}</h1>
          {sub && <p className="hero-sub">{sub}</p>}
        </div>
        {actions && <div className="actions">{actions}</div>}
      </div>
      {children && <div className="kpi-row">{children}</div>}
    </section>
  );
}

export function KpiTile({
  icon: Icon,
  label,
  value,
  decimals = 0,
  prefix = '',
  suffix = '',
  hint,
  tone,
}: {
  icon: LucideIcon;
  label: string;
  value: number | null;
  decimals?: number;
  prefix?: string;
  suffix?: string;
  hint?: ReactNode;
  tone?: 'good' | 'warn' | 'bad';
}) {
  const shown = useCountUp(value ?? 0, decimals);
  return (
    <div className={`kpi-tile${tone ? ` tone-${tone}` : ''}`}>
      <span className="kpi-tile-icon">
        <Icon size={18} aria-hidden />
      </span>
      <span className="kpi-tile-label">{label}</span>
      <strong className="kpi-tile-value">
        {value === null ? '—' : `${prefix}${shown}${suffix}`}
      </strong>
      {hint && <span className="kpi-tile-hint">{hint}</span>}
    </div>
  );
}

/* ------------------------------------------------------------------ mini charts */

/** Arrivals per hour as a compact bar strip. `highlight` marks hour indexes (e.g. the peak or an event window). */
export function MiniBars({
  values,
  firstHour,
  highlight,
  height = 56,
  label,
}: {
  values: number[];
  firstHour: number;
  highlight?: Set<number>;
  height?: number;
  label: string;
}) {
  const max = Math.max(1, ...values);
  const peak = values.indexOf(max);
  return (
    <figure className="minibars" style={{ height }} role="img" aria-label={label}>
      {values.map((v, i) => (
        <span
          key={i}
          className={`mb${highlight?.has(i) ? ' hl' : ''}${i === peak ? ' peak' : ''}`}
          style={{ height: `${Math.max(4, (v / max) * 100)}%` }}
          title={`${String(firstHour + i).padStart(2, '0')}:00 · ${v} arrivals`}
        />
      ))}
    </figure>
  );
}

/** The operating day as a bar with the capacity-drop window marked on it. */
export function DayTimeline({
  dayStart,
  dayEnd,
  start,
  end,
  closed,
}: {
  dayStart: number;
  dayEnd: number;
  start: number;
  end: number;
  closed: boolean;
}) {
  const span = dayEnd - dayStart;
  const left = ((start - dayStart) / span) * 100;
  const width = ((end - start) / span) * 100;
  return (
    <div className="day-tl" aria-hidden>
      <div className="day-tl-track">
        <span className={`day-tl-win${closed ? ' closed' : ''}`} style={{ left: `${left}%`, width: `${Math.max(width, 1.5)}%` }} />
      </div>
      <div className="day-tl-axis">
        <span>{hhmm(dayStart)}</span>
        <span>{hhmm(dayEnd)}</span>
      </div>
    </div>
  );
}

/** Standard vs weighted passenger delay as two proportional bars. */
export function CompareBars({ std, wgt }: { std: number; wgt: number }) {
  const max = Math.max(std, wgt, 1);
  return (
    <div className="cmp-bars" role="img" aria-label={`Passenger delay: first scheduled ${std}, passenger-weighted ${wgt}`}>
      <div className="cmp-row">
        <span>First scheduled</span>
        <i style={{ width: `${(std / max) * 100}%` }} className="std" />
        <b className="mono">{std.toLocaleString('en-US')}</b>
      </div>
      <div className="cmp-row">
        <span>Weighted</span>
        <i style={{ width: `${(wgt / max) * 100}%` }} className="wgt" />
        <b className="mono">{wgt.toLocaleString('en-US')}</b>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ controls */

export function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: { value: T; label: ReactNode; count?: number }[];
  onChange: (v: T) => void;
}) {
  return (
    <div className="seg-ctl" role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button key={o.value} type="button" role="radio" aria-checked={value === o.value} className={value === o.value ? 'on' : ''} onClick={() => onChange(o.value)}>
          {o.label}
          {o.count !== undefined && <span className="seg-count">{o.count}</span>}
        </button>
      ))}
    </div>
  );
}

export function RangeField({
  id,
  label,
  value,
  min,
  max,
  step,
  unit,
  hint,
  onChange,
  disabled,
}: {
  id: string;
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  unit: string;
  hint?: string;
  onChange: (v: number) => void;
  disabled?: boolean;
}) {
  const pct = ((value - min) / (max - min)) * 100;
  return (
    <div className="range-field">
      <div className="range-top">
        <label htmlFor={id}>{label}</label>
        <span className="range-val mono">
          {value}
          <small>{unit}</small>
        </span>
      </div>
      <input
        id={id}
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(Number(e.target.value))}
        style={{ '--pct': `${pct}%` } as CSSProperties}
        aria-describedby={hint ? `${id}-hint` : undefined}
      />
      {hint && (
        <span className="hint" id={`${id}-hint`}>
          {hint}
        </span>
      )}
    </div>
  );
}

export function EmptyState({ icon: Icon, title, text, action }: { icon: LucideIcon; title: string; text: string; action?: ReactNode }) {
  return (
    <div className="empty-state">
      <span className="empty-icon">
        <Icon size={26} aria-hidden />
      </span>
      <h3>{title}</h3>
      <p>{text}</p>
      {action}
    </div>
  );
}
