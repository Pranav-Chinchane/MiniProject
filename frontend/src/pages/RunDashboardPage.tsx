import { ArrowLeft, RotateCcw } from 'lucide-react';
import { useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api } from '../api/client';
import { ApiError } from '../api/errors';
import type { Method, RunDetail, Schedule } from '../api/types';
import { useAuth } from '../auth';
import { AirlineDelayChart } from '../components/AirlineDelayChart';
import { KpiCompare, KpiSingle } from '../components/Kpi';
import { ScheduleTable } from '../components/ScheduleTable';
import { ErrorNotice, Loading, Notice, StatusBadge, ValidBadge } from '../components/ui';
import { dateTime, hhmm, METHOD_LABEL, num, pct, RULE_LABEL } from '../lib/format';
import { useEntrance } from '../lib/motion';
import { useAsync } from '../lib/useAsync';

const FLAG_TEXT: Record<string, string> = {
  SHARE_CONSTRAINED: 'Airline-share constraint was applied (branch-and-bound).',
  TIME_LIMIT: 'Solver stopped at its time limit; best result found is shown.',
  FALLBACK_STANDARD: 'No better result within the limit; the standard RBS result is used.',
  MOCK_DATA: 'Mock mode: greedy stand-in, not the real Hungarian / SCIP result.',
};

export default function RunDashboardPage() {
  const id = Number(useParams().id);
  const { data: run, error, loading } = useAsync(() => api.getRun(id), [id]);

  if (loading && !run) return <Loading label="Loading run…" />;
  if (error)
    return (
      <div className="stack">
        <BackLink />
        <ErrorNotice error={error.status === 404 ? new ApiError(404, 'Run not found. It or its scenario may have been deleted.') : error} />
      </div>
    );
  if (!run) return null;
  return <Dashboard run={run} />;
}

function BackLink() {
  return (
    <Link to="/runs" className="small" style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
      <ArrowLeft size={14} aria-hidden /> Run history
    </Link>
  );
}

function Dashboard({ run }: { run: RunDetail }) {
  const { isCoordinator } = useAuth();
  const root = useRef<HTMLDivElement>(null);
  useEntrance(root, [run.run_id]);
  const navigate = useNavigate();
  const [rerunning, setRerunning] = useState(false);
  const [rerunError, setRerunError] = useState<string | null>(null);
  const get = (m: Method) => run.schedules.find((s) => s.method === m);
  const baseline = get('BASELINE');
  const standard = get('STANDARD_RBS');
  const weighted = get('WEIGHTED_RBS');
  const runwayName = new Map(run.scenario.runways.map((r) => [r.runway_id, r.runway_name]));

  async function rerun() {
    setRerunning(true);
    setRerunError(null);
    try {
      const again = await api.rerun(run.run_id);
      navigate(`/runs/${again.run_id}`);
    } catch (err) {
      setRerunError((err as Error).message);
    } finally {
      setRerunning(false);
    }
  }

  const ev = run.event;
  const evText = ev
    ? `${runwayName.get(ev.runway_id)} ${ev.reduced_rate === 0 ? 'closed' : `reduced to ${ev.reduced_rate}/h`} ${hhmm(ev.start_time)}–${hhmm(ev.end_time)}`
    : 'no capacity-drop event';

  return (
    <div className="stack" ref={root}>
      <BackLink />
      <div className="page-head">
        <div>
          <h1 style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            Run #{run.run_id} <StatusBadge status={run.status} />
            {run.rerun_of !== null &&
              (run.reproducible ? (
                <span className="badge ok">Reproduces run #{run.rerun_of}</span>
              ) : (
                <span className="badge bad">Reproducibility failure vs run #{run.rerun_of}</span>
              ))}
          </h1>
          <p className="sub">
            <Link to={`/scenarios/${run.scenario_id}`}>Scenario #{run.scenario_id}</Link> · {evText} · max delay {run.max_delay} min · tolerance{' '}
            {run.fairness_tolerance} pp · historic weight {run.historic_weight} · by {run.username}, {dateTime(run.created_at)}
          </p>
        </div>
        {isCoordinator && (
          <button type="button" className="btn" onClick={rerun} disabled={rerunning}>
            {rerunning ? <span className="spinner" aria-hidden /> : <RotateCcw size={16} aria-hidden />}
            Run again
          </button>
        )}
      </div>

      {rerunError && <Notice tone="error">{rerunError}</Notice>}
      {run.rerun_of !== null && run.reproducible === false && (
        <Notice tone="error" title="Reproducibility failure.">
          This re-run gave different schedules or metrics from run #{run.rerun_of} (runtime excluded), so the result is not reproducible.
        </Notice>
      )}
      {run.status === 'FAILED' && (
        <Notice tone="error" title="Run failed.">
          {run.failure_reason ?? 'No reason was recorded.'}
        </Notice>
      )}
      {run.status === 'BASELINE_ONLY' && <Notice tone="warn">{run.failure_reason ?? 'RBS needs a capacity-drop event.'}</Notice>}
      {run.status !== 'FAILED' && run.schedules.length === 0 && <p className="empty card">No results.</p>}

      {run.schedules.length > 0 && <Validity schedules={run.schedules} />}

      {standard?.metrics && weighted?.metrics && (
        <Comparison run={run} standard={standard} weighted={weighted} />
      )}

      {run.status === 'BASELINE_ONLY' && baseline?.metrics && <BaselineStats schedule={baseline} />}

      <Violations run={run} />

      {run.schedules.length > 0 && (
        <section className="card" aria-labelledby="schedule-table">
          <div className="card-head">
            <h2 id="schedule-table">Schedules by flight</h2>
          </div>
          <div style={{ paddingTop: 'var(--space-3)' }}>
            <ScheduleTable run={run} />
          </div>
        </section>
      )}
    </div>
  );
}

function Validity({ schedules }: { schedules: Schedule[] }) {
  return (
    <section className="card" aria-labelledby="validity">
      <div className="card-head">
        <h2 id="validity">Verification</h2>
        <span className="small muted">Every schedule is independently re-checked against the operating rules</span>
      </div>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Method</th>
              <th>Verifier</th>
              <th>Solver status</th>
              <th className="r">Runtime</th>
              <th>Notes</th>
            </tr>
          </thead>
          <tbody>
            {schedules.map((s) => (
              <tr key={s.schedule_id}>
                <td>{METHOD_LABEL[s.method]}</td>
                <td>
                  <ValidBadge valid={s.is_valid} count={s.violations.length} />
                </td>
                <td className="mono small">{s.solver_status}</td>
                <td className="r num">{s.metrics ? `${num(s.metrics.runtime_ms)} ms` : '—'}</td>
                <td className="small wrap-cell">
                  {s.flags.length ? s.flags.map((f) => FLAG_TEXT[f] ?? f).join(' ') : <span className="muted">—</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function Comparison({ run, standard, weighted }: { run: RunDetail; standard: Schedule; weighted: Schedule }) {
  const S = standard.metrics!;
  const W = weighted.metrics!;
  const shift = W.airline_share_shift ?? 0;
  const overTolerance = shift > run.fairness_tolerance;
  const anyUnassigned = S.unassigned_count > 0 || W.unassigned_count > 0;
  const min = (n: number) => `${num(n)} min`;

  return (
    <>
      <section aria-labelledby="comparison" className="stack">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', flexWrap: 'wrap', gap: 8 }}>
          <h2 id="comparison">Standard vs passenger-weighted RBS</h2>
          <span className="small muted">{run.affected_flight_ids.length} flights affected by the capacity drop</span>
        </div>
        {anyUnassigned && (
          <Notice tone="info" title="Some flights could not be placed within the maximum delay.">
            Unassigned flights are left out of the delay totals, so the passenger-delay comparison is for information only in this run.
          </Notice>
        )}
        <div className="kpis">
          <KpiCompare label="Total passenger delay" standard={S.total_passenger_delay} weighted={W.total_passenger_delay} format={(n) => `${num(n)} pax·min`} />
          <KpiCompare label="Total flight delay" standard={S.total_flight_delay} weighted={W.total_flight_delay} format={min} />
          <KpiCompare label="Max single-flight delay" standard={S.max_flight_delay} weighted={W.max_flight_delay} format={min} />
          <KpiSingle label="Airline share shift" value={`${shift.toFixed(2)} pp`} bad={overTolerance}>
            <span className={`small ${overTolerance ? '' : 'muted'}`} style={overTolerance ? { color: 'var(--color-destructive)', fontWeight: 600 } : undefined}>
              {overTolerance ? `Above the ${run.fairness_tolerance} pp tolerance` : `Within the ${run.fairness_tolerance} pp tolerance`}
            </span>
          </KpiSingle>
          <KpiCompare
            label="Unassigned flights"
            standard={S.unassigned_count}
            weighted={W.unassigned_count}
            format={(n) => num(n)}
            footnote={`Passengers without a slot: ${num(S.unassigned_passengers)} vs ${num(W.unassigned_passengers)}`}
          />
          <KpiCompare label="Runway utilization" standard={S.runway_utilization} weighted={W.runway_utilization} format={(n) => pct(n, 2)} lowerIsBetter={false} />
          <KpiCompare label="Runtime" standard={S.runtime_ms} weighted={W.runtime_ms} format={(n) => `${num(n)} ms`} lowerIsBetter={null} />
        </div>
      </section>

      <div className="grid-2">
        <section className="card" aria-labelledby="per-airline">
          <div className="card-head">
            <h2 id="per-airline">Delay per airline</h2>
          </div>
          <div className="card-body">
            <AirlineDelayChart airlines={run.scenario.airlines} standard={S} weighted={W} />
          </div>
        </section>
        <section className="card" aria-labelledby="unassigned">
          <div className="card-head">
            <h2 id="unassigned">Unassigned flights</h2>
          </div>
          <Unassigned run={run} schedules={[standard, weighted]} />
        </section>
      </div>
    </>
  );
}

function Unassigned({ run, schedules }: { run: RunDetail; schedules: Schedule[] }) {
  const flight = new Map(run.scenario.flights.map((f) => [f.flight_id, f]));
  const rows = schedules.flatMap((s) => s.entries.filter((e) => e.runway_id === null).map((e) => ({ method: s.method, f: flight.get(e.flight_id)! })));
  if (rows.length === 0) return <p className="empty">Every affected flight got a slot within the maximum delay.</p>;
  return (
    <div className="table-wrap">
      <table>
        <thead>
          <tr>
            <th>Method</th>
            <th>Flight</th>
            <th>Scheduled</th>
            <th className="r">Passengers</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(({ method, f }) => (
            <tr key={`${method}-${f.flight_id}`}>
              <td>{METHOD_LABEL[method]}</td>
              <td className="mono">{f.flight_number}</td>
              <td className="num">{hhmm(f.scheduled_arrival)}</td>
              <td className="r num">{f.passengers}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function BaselineStats({ schedule }: { schedule: Schedule }) {
  const m = schedule.metrics!;
  return (
    <section aria-labelledby="baseline-metrics" className="stack">
      <h2 id="baseline-metrics">Baseline schedule</h2>
      <div className="kpis">
        <KpiSingle label="Total flight delay" value={`${num(m.total_flight_delay)} min`} />
        <KpiSingle label="Total passenger delay" value={`${num(m.total_passenger_delay)} pax·min`} />
        <KpiSingle label="Max single-flight delay" value={`${num(m.max_flight_delay)} min`} />
        <KpiSingle label="Runway utilization" value={pct(m.runway_utilization, 2)} />
        <KpiSingle label="Runtime" value={`${num(m.runtime_ms)} ms`} />
      </div>
    </section>
  );
}

function Violations({ run }: { run: RunDetail }) {
  const flight = new Map(run.scenario.flights.map((f) => [f.flight_id, f.flight_number]));
  const runway = new Map(run.scenario.runways.map((r) => [r.runway_id, r.runway_name]));
  const rows = run.schedules.flatMap((s) => s.violations.map((v, i) => ({ s, v, i })));
  if (rows.length === 0) return null;
  return (
    <section className="card kpi bad" aria-labelledby="violations" style={{ padding: 0 }}>
      <div className="card-head">
        <h2 id="violations" style={{ color: 'var(--color-destructive)' }}>
          Hard-rule violations ({rows.length})
        </h2>
      </div>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Method</th>
              <th>Rule</th>
              <th>Flight</th>
              <th>Runway</th>
              <th>Detail</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ s, v, i }) => (
              <tr key={`${s.schedule_id}-${i}`}>
                <td>{METHOD_LABEL[s.method]}</td>
                <td>
                  <span className="badge bad">{v.rule_code}</span> <span className="small">{RULE_LABEL[v.rule_code]}</span>
                </td>
                <td className="mono">{v.flight_id !== null ? flight.get(v.flight_id) ?? v.flight_id : '—'}</td>
                <td className="mono">{v.runway_id !== null ? runway.get(v.runway_id) ?? v.runway_id : '—'}</td>
                <td style={{ whiteSpace: 'normal' }}>{v.detail}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
