import { ArrowDown, ArrowUp, Minus } from 'lucide-react';
import type { ReactNode } from 'react';

/** One metric, standard vs weighted RBS, with the change. `lowerIsBetter=null` means neutral (e.g. runtime). */
export function KpiCompare({
  label,
  standard,
  weighted,
  format,
  lowerIsBetter = true,
  footnote,
}: {
  label: string;
  standard: number;
  weighted: number;
  format: (n: number) => string;
  lowerIsBetter?: boolean | null;
  footnote?: ReactNode;
}) {
  const diff = weighted - standard;
  const change = standard === 0 ? (weighted === 0 ? 0 : null) : (diff / standard) * 100;
  let tone: 'better' | 'worse' | 'same' = 'same';
  if (diff !== 0 && lowerIsBetter !== null) tone = (diff < 0) === lowerIsBetter ? 'better' : 'worse';
  const Icon = diff < 0 ? ArrowDown : diff > 0 ? ArrowUp : Minus;
  const words = diff === 0 ? 'no change' : `${diff < 0 ? 'lower' : 'higher'} than standard`;

  return (
    <div className="card kpi" data-enter>
      <div className="label">{label}</div>
      <dl className="pair">
        <dt>Standard</dt>
        <dd>{format(standard)}</dd>
        <dt>Weighted</dt>
        <dd className="weighted">{format(weighted)}</dd>
      </dl>
      <span className={`delta ${tone}`}>
        <Icon size={14} aria-hidden />
        {diff === 0
          ? 'No change'
          : change === null || lowerIsBetter === null
            ? format(Math.abs(diff)) // neutral metrics (runtime): a percentage of a 1 ms baseline is meaningless
            : `${Math.abs(change).toFixed(1)}%`}
        {diff !== 0 && <span style={{ fontWeight: 400 }}>{words}</span>}
      </span>
      {footnote && <span className="small muted">{footnote}</span>}
    </div>
  );
}

export function KpiSingle({
  label,
  value,
  bad,
  children,
}: {
  label: string;
  value: string;
  bad?: boolean;
  children?: ReactNode;
}) {
  return (
    <div className={`card kpi${bad ? ' bad' : ''}`} data-enter>
      <div className="label">{label}</div>
      <div className="num" style={{ fontSize: 22, fontWeight: 600, color: bad ? 'var(--color-destructive)' : undefined }}>
        {value}
      </div>
      {children}
    </div>
  );
}
