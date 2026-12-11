import { Bar, BarChart, CartesianGrid, LabelList, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import type { Airline, Metrics } from '../api/types';
import { num } from '../lib/format';

interface Row {
  code: string;
  name: string;
  standard: number;
  weighted: number;
}

/**
 * Grouped bar chart (ui-ux-pro-max chart guidance: compare categories -> grouped bar, same hue family,
 * sorted descending, direct value labels, never colour alone) plus a data table as the accessible fallback.
 */
export function AirlineDelayChart({ airlines, standard, weighted }: { airlines: Airline[]; standard: Metrics; weighted: Metrics }) {
  const std = new Map(standard.delay_per_airline.map((d) => [d.airline_id, d.flight_delay]));
  const wgt = new Map(weighted.delay_per_airline.map((d) => [d.airline_id, d.flight_delay]));
  const rows: Row[] = airlines
    .map((a) => ({ code: a.airline_code, name: a.airline_name, standard: std.get(a.airline_id) ?? 0, weighted: wgt.get(a.airline_id) ?? 0 }))
    .sort((a, b) => b.standard - a.standard || b.weighted - a.weighted);
  const totalS = rows.reduce((s, r) => s + r.standard, 0);
  const totalW = rows.reduce((s, r) => s + r.weighted, 0);
  const share = (v: number, t: number) => (t ? `${((v / t) * 100).toFixed(1)}%` : '—');

  return (
    <div className="stack">
      <div className="legend" aria-hidden>
        <span>
          <span className="swatch" style={{ background: 'var(--chart-standard)' }} />
          Standard RBS
        </span>
        <span>
          <span className="swatch" style={{ background: 'var(--chart-weighted)' }} />
          Passenger-weighted RBS
        </span>
      </div>
      <div
        className="chart-box"
        role="img"
        aria-label={`Delay minutes per airline. ${rows.map((r) => `${r.code}: standard ${r.standard}, weighted ${r.weighted}`).join('; ')}.`}
      >
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={rows} margin={{ top: 22, right: 8, left: 0, bottom: 0 }} barGap={2}>
            <CartesianGrid vertical={false} stroke="var(--color-border)" />
            <XAxis dataKey="code" tick={{ fill: 'var(--color-muted-foreground)', fontSize: 12 }} axisLine={false} tickLine={false} />
            <YAxis
              tick={{ fill: 'var(--color-muted-foreground)', fontSize: 12 }}
              axisLine={false}
              tickLine={false}
              width={48}
              tickFormatter={(v: number) => num(v)}
            />
            <Tooltip
              cursor={{ fill: 'var(--color-row-highlight)' }}
              contentStyle={{
                background: 'var(--color-card)',
                border: '1px solid var(--color-border)',
                borderRadius: 6,
                fontSize: 13,
              }}
              formatter={(v: number, key: string) => [`${num(v)} min`, key === 'standard' ? 'Standard RBS' : 'Weighted RBS']}
            />
            <Bar dataKey="standard" fill="var(--chart-standard)" radius={[3, 3, 0, 0]} isAnimationActive={false}>
              <LabelList dataKey="standard" position="top" fontSize={11} fill="var(--color-muted-foreground)" />
            </Bar>
            <Bar dataKey="weighted" fill="var(--chart-weighted)" radius={[3, 3, 0, 0]} isAnimationActive={false}>
              <LabelList dataKey="weighted" position="top" fontSize={11} fill="var(--color-foreground)" />
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>
      <div className="table-wrap">
        <table>
          <caption className="sr-only">Delay per airline, standard versus passenger-weighted RBS</caption>
          <thead>
            <tr>
              <th>Airline</th>
              <th className="r">Standard (min)</th>
              <th className="r">Share</th>
              <th className="r">Weighted (min)</th>
              <th className="r">Share</th>
              <th className="r">Change</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.code}>
                <td>
                  <span className="mono">{r.code}</span> <span className="muted small">{r.name}</span>
                </td>
                <td className="r num">{num(r.standard)}</td>
                <td className="r num muted">{share(r.standard, totalS)}</td>
                <td className="r num">{num(r.weighted)}</td>
                <td className="r num muted">{share(r.weighted, totalW)}</td>
                <td className="r num">
                  {r.weighted - r.standard > 0 ? '+' : ''}
                  {num(r.weighted - r.standard)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="small muted">
        Shares in this table cover the whole schedule. The airline share shift above uses only the flights affected by the capacity drop.
      </p>
    </div>
  );
}
