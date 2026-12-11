import { Activity, BadgeCheck, CheckCircle2, History, Play, RotateCcw, Search, TrendingDown } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Area, AreaChart, CartesianGrid, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { api } from '../api/client';
import type { RunListItem, RunStatus } from '../api/types';
import { useAuth } from '../auth';
import { CompareBars, EmptyState, KpiTile, PageHero, Segmented } from '../components/premium';
import { ErrorNotice, Loading, Notice, StatusBadge } from '../components/ui';
import { dateTime, num } from '../lib/format';
import { useAsync } from '../lib/useAsync';

type Filter = 'ALL' | RunStatus;

const saving = (r: RunListItem) =>
  r.std_passenger_delay && r.wgt_passenger_delay !== null ? ((r.std_passenger_delay - r.wgt_passenger_delay) / r.std_passenger_delay) * 100 : null;

const dayKey = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' });

export default function RunHistoryPage() {
  const { isCoordinator } = useAuth();
  const navigate = useNavigate();
  const { data, error, loading } = useAsync(() => api.listRuns(), []);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [rerunError, setRerunError] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>('ALL');
  const [query, setQuery] = useState('');

  async function rerun(id: number) {
    setBusyId(id);
    setRerunError(null);
    try {
      const run = await api.rerun(id);
      navigate(`/runs/${run.run_id}`);
    } catch (err) {
      setRerunError((err as Error).message);
      setBusyId(null);
    }
  }

  const runs = data ?? [];
  const stats = useMemo(() => {
    const completed = runs.filter((r) => r.status === 'COMPLETED');
    const savings = completed.map(saving).filter((v): v is number => v !== null);
    const reruns = runs.filter((r) => r.rerun_of !== null);
    return {
      total: runs.length,
      completedPct: runs.length ? (completed.length / runs.length) * 100 : 0,
      avgSaving: savings.length ? savings.reduce((a, b) => a + b, 0) / savings.length : null,
      reruns: reruns.length,
      reproduced: reruns.filter((r) => r.reproducible).length,
      counts: {
        ALL: runs.length,
        COMPLETED: completed.length,
        BASELINE_ONLY: runs.filter((r) => r.status === 'BASELINE_ONLY').length,
        FAILED: runs.filter((r) => r.status === 'FAILED').length,
      } as Record<Filter, number>,
    };
  }, [runs]);

  const trend = useMemo(
    () =>
      [...runs]
        .filter((r) => r.status === 'COMPLETED' && saving(r) !== null)
        .sort((a, b) => a.run_id - b.run_id)
        .map((r) => ({ run: `#${r.run_id}`, saving: Math.round(saving(r)! * 10) / 10, shift: r.share_shift ?? 0 })),
    [runs],
  );

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase().replace('#', '');
    return runs.filter(
      (r) =>
        (filter === 'ALL' || r.status === filter) &&
        (!q || String(r.run_id) === q || String(r.scenario_id) === q || r.username.toLowerCase().includes(q)),
    );
  }, [runs, filter, query]);

  const groups = useMemo(() => {
    const m = new Map<string, RunListItem[]>();
    visible.forEach((r) => {
      const k = dayKey(r.created_at);
      m.set(k, [...(m.get(k) ?? []), r]);
    });
    return [...m];
  }, [visible]);

  return (
    <div className="stack">
      <PageHero
        eyebrow="Workspace · Run history"
        title="Run history"
        sub={`Every stored plan, its trade-offs and its verification${isCoordinator ? '. Re-run any of them to prove it reproduces.' : '.'}`}
        actions={
          isCoordinator && (
            <Link className="btn primary" to="/runs/new">
              <Play size={17} aria-hidden /> New run
            </Link>
          )
        }
      >
        <KpiTile icon={History} label="Runs stored" value={data ? stats.total : null} />
        <KpiTile icon={CheckCircle2} label="Completed" value={data ? stats.completedPct : null} decimals={0} suffix="%" tone="good" hint={`${stats.counts.FAILED} failed · ${stats.counts.BASELINE_ONLY} baseline only`} />
        <KpiTile
          icon={TrendingDown}
          label="Avg passenger delay saved"
          value={data ? stats.avgSaving : null}
          decimals={1}
          suffix="%"
          tone="good"
          hint="Weighted vs first scheduled"
        />
        <KpiTile icon={BadgeCheck} label="Reproduced re-runs" value={data ? stats.reproduced : null} hint={`of ${stats.reruns} re-runs`} />
      </PageHero>

      <ErrorNotice error={error} />
      {rerunError && <Notice tone="error">{rerunError}</Notice>}

      {loading && !data ? (
        <Loading />
      ) : runs.length === 0 ? (
        <div className="card">
          <EmptyState
            icon={Activity}
            title="No runs yet"
            text="Runs appear here once a coordinator re-plans a scenario. Each one keeps its inputs, schedules and metrics."
            action={
              isCoordinator && (
                <Link className="btn primary" to="/runs/new">
                  <Play size={17} aria-hidden /> Start a run
                </Link>
              )
            }
          />
        </div>
      ) : (
        <>
          {trend.length > 1 && (
            <section className="card trend-card" aria-labelledby="trend-title">
              <div className="trend-head">
                <div>
                  <h2 id="trend-title">Passenger delay saved per run</h2>
                  <p className="small muted">Passenger-weighted vs first-scheduled re-planning, completed runs in order.</p>
                </div>
                <span className="badge ok">Best {Math.max(...trend.map((t) => t.saving))}%</span>
              </div>
              <div className="trend-box" role="img" aria-label={`Passenger delay saved per run: ${trend.map((t) => `${t.run} ${t.saving}%`).join(', ')}`}>
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={trend} margin={{ top: 8, right: 8, left: -8, bottom: 0 }}>
                    <defs>
                      <linearGradient id="trend-fill" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="#2f6bff" stopOpacity={0.28} />
                        <stop offset="100%" stopColor="#2f6bff" stopOpacity={0} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid vertical={false} stroke="#e8edf3" />
                    <XAxis dataKey="run" tick={{ fill: 'rgb(13 33 44 / 0.5)', fontSize: 11 }} axisLine={false} tickLine={false} />
                    <YAxis tick={{ fill: 'rgb(13 33 44 / 0.5)', fontSize: 11 }} axisLine={false} tickLine={false} unit="%" width={44} />
                    <ReferenceLine y={0} stroke="rgb(13 33 44 / 0.35)" strokeDasharray="4 4" />
                    <Tooltip
                      contentStyle={{ borderRadius: 12, border: '1px solid #d7e2ea', fontSize: 13 }}
                      formatter={(v: number, k: string) => (k === 'saving' ? [`${v}%`, 'Passenger delay saved'] : [`${v} pp`, 'Share shift'])}
                    />
                    <Area type="monotone" dataKey="saving" stroke="#2f6bff" strokeWidth={2.5} fill="url(#trend-fill)" dot={{ r: 3, fill: '#2f6bff' }} isAnimationActive={false} />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            </section>
          )}

          <div className="toolbar">
            <Segmented<Filter>
              label="Filter by status"
              value={filter}
              onChange={setFilter}
              options={[
                { value: 'ALL', label: 'All', count: stats.counts.ALL },
                { value: 'COMPLETED', label: 'Completed', count: stats.counts.COMPLETED },
                { value: 'BASELINE_ONLY', label: 'Baseline only', count: stats.counts.BASELINE_ONLY },
                { value: 'FAILED', label: 'Failed', count: stats.counts.FAILED },
              ]}
            />
            <div className="search-input">
              <Search size={16} aria-hidden />
              <label className="sr-only" htmlFor="run-search">
                Search runs
              </label>
              <input id="run-search" placeholder="Run #, scenario # or user" value={query} onChange={(e) => setQuery(e.target.value)} />
            </div>
          </div>

          {visible.length === 0 ? (
            <div className="card">
              <EmptyState icon={Search} title="No runs match" text="Try another status or clear the search." />
            </div>
          ) : (
            <div className="run-list">
              {groups.map(([day, items]) => (
                <div key={day} className="run-list">
                  <p className="day-label">{day}</p>
                  {items.map((r) => (
                    <RunCard key={r.run_id} r={r} canRerun={isCoordinator} busy={busyId === r.run_id} disabled={busyId !== null} onRerun={() => rerun(r.run_id)} />
                  ))}
                </div>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}

function RunCard({ r, canRerun, busy, disabled, onRerun }: { r: RunListItem; canRerun: boolean; busy: boolean; disabled: boolean; onRerun: () => void }) {
  const s = saving(r);
  const overTol = r.share_shift !== null && r.share_shift > r.fairness_tolerance;
  return (
    <article className={`run-card st-${r.status}`}>
      <div>
        <div className="run-id">
          <Link to={`/runs/${r.run_id}`}>Run #{r.run_id}</Link>
          <StatusBadge status={r.status} />
        </div>
        <div className="run-meta">
          Scenario #{r.scenario_id} · {r.event_id !== null ? `event #${r.event_id}` : 'no event'} · {r.username}
          <br />
          {dateTime(r.created_at)}
          {r.runtime_ms !== null && <> · {num(r.runtime_ms)} ms</>}
        </div>
      </div>

      <div>
        {r.std_passenger_delay !== null && r.wgt_passenger_delay !== null ? (
          <CompareBars std={r.std_passenger_delay} wgt={r.wgt_passenger_delay} />
        ) : (
          <p className="run-note">{r.failure_reason ?? 'No re-plan in this run.'}</p>
        )}
      </div>

      <div className="run-fair">
        {s !== null ? (
          <>
            <span>Passenger delay saved</span>
            <strong className={s > 0 ? 'good-t' : undefined}>{s > 0 ? '−' : ''}{Math.abs(s).toFixed(1)}%</strong>
            <span className={`badge ${overTol ? 'bad' : 'neutral'}`} style={{ justifySelf: 'start' }}>
              Share shift {r.share_shift?.toFixed(2)} / {r.fairness_tolerance} pp
            </span>
          </>
        ) : (
          <span>max delay {r.max_delay} min · tolerance {r.fairness_tolerance} pp</span>
        )}
        {r.rerun_of !== null && (
          <span className={`badge ${r.reproducible ? 'ok' : 'bad'}`} style={{ justifySelf: 'start' }}>
            {r.reproducible ? `Reproduces #${r.rerun_of}` : `Differs from #${r.rerun_of}`}
          </span>
        )}
      </div>

      <div className="actions">
        <Link className="btn sm" to={`/runs/${r.run_id}`}>
          Open
        </Link>
        {canRerun && (
          <button type="button" className="btn sm" onClick={onRerun} disabled={disabled} aria-label={`Re-run run ${r.run_id}`}>
            {busy ? <span className="spinner" aria-hidden /> : <RotateCcw size={15} aria-hidden />}
            Re-run
          </button>
        )}
      </div>
    </article>
  );
}
