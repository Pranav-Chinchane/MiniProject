import { ArrowDown, ArrowUp, ArrowUpDown } from 'lucide-react';
import { useMemo, useState } from 'react';
import type { Method, RunDetail, ScheduleEntry } from '../api/types';
import { hhmm, METHOD_LABEL } from '../lib/format';

type SortKey = 'flight' | 'scheduled' | 'passengers' | Method;

/** UC-05 step 4: each flight's original slot, new slot and delay, for every method in the run. */
export function ScheduleTable({ run }: { run: RunDetail }) {
  const s = run.scenario;
  const methods = run.schedules.map((x) => x.method);
  const affected = useMemo(() => new Set(run.affected_flight_ids), [run.affected_flight_ids]);
  const [onlyAffected, setOnlyAffected] = useState(affected.size > 0);
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: 'scheduled', dir: 1 });

  const airlineCode = useMemo(() => new Map(s.airlines.map((a) => [a.airline_id, a.airline_code])), [s.airlines]);
  const runwayName = useMemo(() => new Map(s.runways.map((r) => [r.runway_id, r.runway_name])), [s.runways]);
  const byMethod = useMemo(
    () => new Map(run.schedules.map((sch) => [sch.method, new Map(sch.entries.map((e) => [e.flight_id, e]))])),
    [run.schedules],
  );

  const rows = useMemo(() => {
    const q = query.trim().toUpperCase();
    const delayOf = (m: Method, id: number) => {
      const e = byMethod.get(m)?.get(id);
      return e?.delay ?? Number.POSITIVE_INFINITY; // unassigned sorts last
    };
    return s.flights
      .filter((f) => (!onlyAffected || affected.has(f.flight_id)) && (!q || f.flight_number.toUpperCase().includes(q)))
      .sort((a, b) => {
        let d = 0;
        if (sort.key === 'flight') d = a.flight_number.localeCompare(b.flight_number);
        else if (sort.key === 'scheduled') d = a.scheduled_arrival - b.scheduled_arrival;
        else if (sort.key === 'passengers') d = a.passengers - b.passengers;
        else d = delayOf(sort.key, a.flight_id) - delayOf(sort.key, b.flight_id);
        return d * sort.dir || a.flight_number.localeCompare(b.flight_number);
      });
  }, [s.flights, onlyAffected, affected, query, sort, byMethod]);

  const header = (key: SortKey, label: string, right = false) => {
    const active = sort.key === key;
    const Icon = !active ? ArrowUpDown : sort.dir === 1 ? ArrowUp : ArrowDown;
    return (
      <th className={right ? 'r' : undefined} aria-sort={active ? (sort.dir === 1 ? 'ascending' : 'descending') : 'none'}>
        <button
          type="button"
          className="sort"
          onClick={() => setSort((cur) => ({ key, dir: cur.key === key ? (cur.dir === 1 ? -1 : 1) : 1 }))}
        >
          {label}
          <Icon size={12} aria-hidden />
        </button>
      </th>
    );
  };

  const slot = (e: ScheduleEntry | undefined) => {
    if (!e) return <span className="muted">—</span>;
    if (e.runway_id === null) return <span className="badge warn">Unassigned</span>;
    return (
      <>
        <span className="mono">
          {runwayName.get(e.runway_id)} {hhmm(e.slot_start)}
        </span>{' '}
        <span className={`num small ${e.delay ? '' : 'muted'}`}>+{e.delay}</span>
      </>
    );
  };

  return (
    <div className="stack">
      <div className="actions" style={{ alignItems: 'center', padding: '0 var(--space-4)' }}>
        <label className="sr-only" htmlFor="flight-search">
          Search flight number
        </label>
        <input id="flight-search" placeholder="Search flight number" value={query} onChange={(e) => setQuery(e.target.value)} style={{ width: 220 }} />
        {affected.size > 0 && (
          <label className="checkbox">
            <input type="checkbox" checked={onlyAffected} onChange={(e) => setOnlyAffected(e.target.checked)} />
            Only flights affected by the capacity drop ({affected.size})
          </label>
        )}
        <span className="small muted" aria-live="polite" style={{ marginLeft: 'auto' }}>
          {rows.length} flight{rows.length === 1 ? '' : 's'} · delay in minutes from scheduled arrival
        </span>
      </div>
      <div className="table-wrap tall">
        <table>
          <thead>
            <tr>
              {header('flight', 'Flight')}
              <th>Airline</th>
              {header('passengers', 'Pax', true)}
              {header('scheduled', 'Scheduled')}
              {methods.map((m) => (
                <SortableMethod key={m} method={m} render={header} />
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr>
                <td colSpan={4 + methods.length} className="empty">
                  No flights match.
                </td>
              </tr>
            ) : (
              rows.map((f) => (
                <tr key={f.flight_id} className={affected.has(f.flight_id) ? 'is-affected' : undefined}>
                  <td className="mono">
                    {f.flight_number}
                    {f.historic && (
                      <span className="badge info" style={{ marginLeft: 6 }} title="Historic slot">
                        H
                      </span>
                    )}
                    {affected.has(f.flight_id) && <span className="sr-only"> (affected)</span>}
                  </td>
                  <td className="mono">{airlineCode.get(f.airline_id)}</td>
                  <td className="r num">{f.passengers}</td>
                  <td className="num">{hhmm(f.scheduled_arrival)}</td>
                  {methods.map((m) => (
                    <td key={m}>{slot(byMethod.get(m)?.get(f.flight_id))}</td>
                  ))}
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function SortableMethod({ method, render }: { method: Method; render: (key: SortKey, label: string) => JSX.Element }) {
  return render(method, METHOD_LABEL[method]);
}
