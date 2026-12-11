import { CalendarClock, Database, Layers, LayoutGrid, Play, Plane, Plus, Rows3, Search, Trash2, TriangleAlert, Users, X } from 'lucide-react';
import { useMemo, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api/client';
import { ApiError } from '../api/errors';
import type { ScenarioInput, ScenarioSummary } from '../api/types';
import { useAuth } from '../auth';
import { EmptyState, KpiTile, MiniBars, PageHero, Segmented } from '../components/premium';
import { ScenarioDeck } from '../components/ScenarioDeck';
import { ConfirmDialog, ErrorNotice, Field, Loading, Notice, describe } from '../components/ui';
import { dateTime, fromMinutes, hhmm, num, pct, toMinutes } from '../lib/format';
import { useAsync } from '../lib/useAsync';

interface FormState {
  n_flights: string;
  n_airlines: string;
  n_runways: string;
  seed: string;
  load_factor: string; // percent
  historic_share: string; // percent
  bin_minutes: string;
  day_start: string; // HH:MM
  day_end: string;
}

// Default scenario parameters.
const DEFAULTS: FormState = {
  n_flights: '200',
  n_airlines: '5',
  n_runways: '2',
  seed: '42',
  load_factor: '85',
  historic_share: '60',
  bin_minutes: '15',
  day_start: fromMinutes(360),
  day_end: fromMinutes(1320),
};

const PRESETS: { id: string; title: string; text: string; values: Partial<FormState> }[] = [
  { id: 'regional', title: 'Regional airport', text: '80 arrivals · 3 airlines · 1 runway', values: { n_flights: '80', n_airlines: '3', n_runways: '1' } },
  { id: 'standard', title: 'Standard day', text: '200 arrivals · 5 airlines · 2 runways', values: { n_flights: '200', n_airlines: '5', n_runways: '2' } },
  { id: 'hub', title: 'Busy hub', text: '420 arrivals · 8 airlines · 3 runways', values: { n_flights: '420', n_airlines: '8', n_runways: '3' } },
];

/** Client-side checks that mirror UC-02; the server re-checks everything. */
function validate(f: FormState): Record<string, string> {
  const e: Record<string, string> = {};
  const whole = (v: string) => /^\d+$/.test(v.trim());
  if (!whole(f.n_flights) || Number(f.n_flights) < 1) e.n_flights = 'Enter a whole number above 0.';
  if (!whole(f.n_airlines) || Number(f.n_airlines) < 1) e.n_airlines = 'Enter a whole number above 0.';
  if (!whole(f.n_runways) || Number(f.n_runways) < 1) e.n_runways = 'Enter a whole number above 0.';
  if (!whole(f.seed)) e.seed = 'Enter a whole number, 0 or above.';
  const lf = Number(f.load_factor);
  if (f.load_factor.trim() === '' || !(lf > 0 && lf <= 100)) e.load_factor = 'Must be above 0% and at most 100%.';
  const hs = Number(f.historic_share);
  if (f.historic_share.trim() === '' || !(hs >= 0 && hs <= 100)) e.historic_share = 'Must be between 0% and 100%.';
  if (!f.day_start) e.day_start = 'Enter a start time.';
  if (!f.day_end) e.day_end = 'Enter an end time.';
  else if (f.day_start && toMinutes(f.day_end) <= toMinutes(f.day_start)) e.day_end = 'Must be after the day start.';
  return e;
}

function toInput(f: FormState): ScenarioInput {
  return {
    n_flights: Number(f.n_flights),
    n_airlines: Number(f.n_airlines),
    n_runways: Number(f.n_runways),
    seed: Number(f.seed),
    load_factor: Number(f.load_factor) / 100,
    historic_share: Number(f.historic_share) / 100,
    bin_minutes: Number(f.bin_minutes),
    day_start: toMinutes(f.day_start),
    day_end: toMinutes(f.day_end),
  };
}

type View = 'deck' | 'cards' | 'table';

export default function ScenariosPage() {
  const { isCoordinator } = useAuth();
  const { data, error, loading, reload } = useAsync(() => api.listScenarios(), []);
  const [showForm, setShowForm] = useState(false);
  const [created, setCreated] = useState<ScenarioSummary | null>(null);
  const [toDelete, setToDelete] = useState<ScenarioSummary | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [view, setView] = useState<View>('deck');
  const [query, setQuery] = useState('');

  const totals = useMemo(() => {
    const list = data ?? [];
    return {
      scenarios: list.length,
      flights: list.reduce((n, s) => n + s.n_flights, 0),
      passengers: list.reduce((n, s) => n + (s.total_passengers ?? 0), 0),
      events: list.reduce((n, s) => n + s.event_count, 0),
      runs: list.reduce((n, s) => n + s.run_count, 0),
    };
  }, [data]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return data ?? [];
    return (data ?? []).filter((s) => `#${s.scenario_id} ${s.seed} ${s.dataset_hash}`.toLowerCase().includes(q));
  }, [data, query]);

  async function confirmDelete() {
    if (!toDelete) return;
    setDeleting(true);
    setDeleteError(null);
    try {
      await api.deleteScenario(toDelete.scenario_id);
      setToDelete(null);
      setCreated(null);
      reload();
    } catch (err) {
      setDeleteError((err as Error).message);
    } finally {
      setDeleting(false);
    }
  }

  const askDelete = (s: ScenarioSummary) => {
    setDeleteError(null);
    setToDelete(s);
  };

  return (
    <div className="stack">
      <PageHero
        eyebrow="Workspace · Scenarios"
        title="Scenarios"
        sub="Simulated airport days to plan against. The same seed and inputs always produce exactly the same day."
        actions={
          isCoordinator &&
          !showForm && (
            <button type="button" className="btn primary" onClick={() => setShowForm(true)}>
              <Plus size={18} aria-hidden /> New scenario
            </button>
          )
        }
      >
        <KpiTile icon={Database} label="Scenarios" value={data ? totals.scenarios : null} hint={`${num(totals.runs)} runs stored`} />
        <KpiTile icon={Plane} label="Arrivals modelled" value={data ? totals.flights : null} />
        <KpiTile icon={Users} label="Passengers" value={data ? totals.passengers : null} />
        <KpiTile icon={TriangleAlert} label="Disruption events" value={data ? totals.events : null} tone="warn" />
      </PageHero>

      {showForm && (
        <NewScenarioForm
          onCancel={() => setShowForm(false)}
          onCreated={(s) => {
            setCreated(s);
            setShowForm(false);
            reload();
          }}
        />
      )}

      {created && (
        <Notice tone="success" title={`Scenario #${created.scenario_id} created.`}>
          {created.n_flights} arrivals, {created.n_airlines} airlines, {created.n_runways} runways.{' '}
          {created.identical_to !== null && <>The data is identical to scenario #{created.identical_to} (same dataset hash). </>}
          <Link to={`/scenarios/${created.scenario_id}`}>Open it</Link>
        </Notice>
      )}

      <ErrorNotice error={error} />

      {loading && !data ? (
        <Loading />
      ) : data && data.length === 0 ? (
        <div className="card">
          <EmptyState
            icon={Database}
            title="No scenarios yet"
            text={isCoordinator ? 'Generate a simulated airport day to start planning. Pick a preset or set every detail yourself.' : 'A slot coordinator has not created any scenarios yet.'}
            action={
              isCoordinator && (
                <button type="button" className="btn primary" onClick={() => setShowForm(true)}>
                  <Plus size={18} aria-hidden /> New scenario
                </button>
              )
            }
          />
        </div>
      ) : data ? (
        <>
          <div className="toolbar">
            <div className="toolbar-left">
              <div className="search-input">
                <Search size={16} aria-hidden />
                <label className="sr-only" htmlFor="sc-search">
                  Search scenarios
                </label>
                <input id="sc-search" placeholder="Search by #, seed or hash" value={query} onChange={(e) => setQuery(e.target.value)} />
              </div>
              <span className="small muted" aria-live="polite">
                {filtered.length} of {data.length}
              </span>
            </div>
            <Segmented<View>
              label="View"
              value={view}
              onChange={setView}
              options={[
                { value: 'deck', label: <><Layers size={15} aria-hidden /> Deck</> },
                { value: 'cards', label: <><LayoutGrid size={15} aria-hidden /> Cards</> },
                { value: 'table', label: <><Rows3 size={15} aria-hidden /> Table</> },
              ]}
            />
          </div>

          {filtered.length === 0 ? (
            <div className="card">
              <EmptyState icon={Search} title="No matches" text="No scenario matches that search. Try a scenario number, a seed or part of a hash." />
            </div>
          ) : view === 'deck' ? (
            <ScenarioDeck items={filtered} canEdit={isCoordinator} onDelete={askDelete} />
          ) : view === 'cards' ? (
            <div className="card-grid">
              {filtered.map((s) => (
                <ScenarioCard key={s.scenario_id} s={s} canEdit={isCoordinator} onDelete={() => askDelete(s)} />
              ))}
            </div>
          ) : (
            <ScenarioTable rows={filtered} canEdit={isCoordinator} onDelete={askDelete} />
          )}
        </>
      ) : null}

      <ConfirmDialog
        open={toDelete !== null}
        title={`Delete scenario #${toDelete?.scenario_id ?? ''}?`}
        confirmLabel="Delete scenario"
        busy={deleting}
        onConfirm={confirmDelete}
        onCancel={() => setToDelete(null)}
      >
        <p>
          This removes the scenario and its {toDelete?.event_count ?? 0} capacity-drop event{toDelete?.event_count === 1 ? '' : 's'}.
        </p>
        {toDelete && toDelete.run_count > 0 && (
          <Notice tone="warn" title={`${toDelete.run_count} stored run${toDelete.run_count === 1 ? '' : 's'} will be deleted too.`}>
            This cannot be undone.
          </Notice>
        )}
        {deleteError && <Notice tone="error">{deleteError}</Notice>}
      </ConfirmDialog>
    </div>
  );
}

function ScenarioCard({ s, canEdit, onDelete }: { s: ScenarioSummary; canEdit: boolean; onDelete: () => void }) {
  const first = Math.floor(s.day_start / 60);
  const values = s.hourly_arrivals ?? [];
  const peak = values.length ? values.indexOf(Math.max(...values)) : -1;
  return (
    <article className="sc-card">
      <div className="sc-card-top">
        <div>
          <Link to={`/scenarios/${s.scenario_id}`} className="sc-id">
            Scenario #{s.scenario_id}
          </Link>
          <div className="sc-meta">
            {dateTime(s.created_at)} · seed <span className="mono">{s.seed}</span>
          </div>
        </div>
        {s.identical_to !== null ? <span className="badge info">Twin of #{s.identical_to}</span> : <span className="badge neutral mono">{s.dataset_hash.slice(0, 6)}</span>}
      </div>

      <div className="sc-profile">
        <div className="sc-profile-head">
          <span>Arrivals per hour</span>
          <span>{peak >= 0 ? `Peak ${String(first + peak).padStart(2, '0')}:00 · ${values[peak]}` : '—'}</span>
        </div>
        <MiniBars values={values} firstHour={first} label={`Arrivals per hour for scenario ${s.scenario_id}, peak ${values[peak] ?? 0}`} />
        <div className="day-tl-axis">
          <span>{hhmm(s.day_start)}</span>
          <span>{hhmm(s.day_end)}</span>
        </div>
      </div>

      <div className="sc-chips">
        <span className="chip-stat">
          <b>{s.n_flights}</b> arrivals
        </span>
        <span className="chip-stat">
          <b>{num(s.total_passengers ?? 0)}</b> pax
        </span>
        <span className="chip-stat">
          <b>{s.n_airlines}</b> airlines
        </span>
        <span className="chip-stat">
          <b>{s.n_runways}</b> runways
        </span>
        <span className="chip-stat">
          LF <b>{pct(s.load_factor * 100, 0)}</b>
        </span>
      </div>

      <div className="sc-foot">
        <div className="sc-counts">
          <span>
            <b>{s.event_count}</b> events
          </span>
          <span>
            <b>{s.run_count}</b> runs
          </span>
        </div>
        {canEdit && (
          <div className="actions">
            <Link className="btn sm" to={`/runs/new?scenario=${s.scenario_id}`} aria-label={`Run all on scenario ${s.scenario_id}`}>
              <Play size={14} aria-hidden /> Run
            </Link>
            <button type="button" className="btn sm danger" onClick={onDelete} aria-label={`Delete scenario ${s.scenario_id}`}>
              <Trash2 size={14} aria-hidden />
            </button>
          </div>
        )}
      </div>
    </article>
  );
}

function ScenarioTable({ rows, canEdit, onDelete }: { rows: ScenarioSummary[]; canEdit: boolean; onDelete: (s: ScenarioSummary) => void }) {
  return (
    <section className="card" aria-label="All scenarios">
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>#</th>
              <th>Created</th>
              <th className="r">Seed</th>
              <th>Profile</th>
              <th className="r">Arrivals</th>
              <th className="r">Pax</th>
              <th className="r">Airlines</th>
              <th className="r">Runways</th>
              <th className="r">Events</th>
              <th className="r">Runs</th>
              <th>
                <span className="sr-only">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((s) => (
              <tr key={s.scenario_id}>
                <td className="num">
                  <Link to={`/scenarios/${s.scenario_id}`}>#{s.scenario_id}</Link>
                </td>
                <td>{dateTime(s.created_at)}</td>
                <td className="r num">{s.seed}</td>
                <td style={{ width: 140 }}>
                  <MiniBars values={s.hourly_arrivals ?? []} firstHour={Math.floor(s.day_start / 60)} height={26} label={`Arrival profile of scenario ${s.scenario_id}`} />
                </td>
                <td className="r num">{s.n_flights}</td>
                <td className="r num">{num(s.total_passengers ?? 0)}</td>
                <td className="r num">{s.n_airlines}</td>
                <td className="r num">{s.n_runways}</td>
                <td className="r num">{s.event_count}</td>
                <td className="r num">{s.run_count}</td>
                <td className="r">
                  <div className="actions" style={{ justifyContent: 'flex-end' }}>
                    <Link className="btn sm" to={`/scenarios/${s.scenario_id}`}>
                      Open
                    </Link>
                    {canEdit && (
                      <button type="button" className="btn sm danger" onClick={() => onDelete(s)} aria-label={`Delete scenario ${s.scenario_id}`}>
                        <Trash2 size={15} aria-hidden /> Delete
                      </button>
                    )}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function NewScenarioForm({ onCancel, onCreated }: { onCancel: () => void; onCreated: (s: ScenarioSummary) => void }) {
  const [form, setForm] = useState<FormState>(DEFAULTS);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof FormState) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const activePreset = PRESETS.find((p) => Object.entries(p.values).every(([k, v]) => form[k as keyof FormState] === v))?.id;

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    const found = validate(form);
    setErrors(found);
    setFormError(null);
    if (Object.keys(found).length) {
      document.getElementById(Object.keys(found)[0])?.focus();
      return;
    }
    setBusy(true);
    try {
      onCreated(await api.createScenario(toInput(form)));
    } catch (err) {
      if (err instanceof ApiError && Object.keys(err.fieldErrors).length) setErrors(err.fieldErrors);
      setFormError((err as Error).message);
      setBusy(false);
    }
  }

  const input = (k: keyof FormState, props: Record<string, unknown> = {}, hint = false) => (
    <input {...describe(k, errors[k], hint)} value={form[k]} onChange={set(k)} inputMode="numeric" {...props} />
  );

  return (
    <section className="card" aria-labelledby="new-scenario">
      <div className="card-head">
        <div>
          <h2 id="new-scenario">New scenario</h2>
          <p className="small muted">Start from a preset, then fine-tune anything.</p>
        </div>
        <button type="button" className="btn sm ghost" onClick={onCancel} aria-label="Close form">
          <X size={18} aria-hidden />
        </button>
      </div>
      <form className="card-body stack" onSubmit={onSubmit} noValidate>
        {formError && <Notice tone="error">{formError}</Notice>}
        <div className="presets" role="radiogroup" aria-label="Presets">
          {PRESETS.map((p) => (
            <button
              key={p.id}
              type="button"
              role="radio"
              aria-checked={activePreset === p.id}
              className={`preset${activePreset === p.id ? ' on' : ''}`}
              onClick={() => setForm((f) => ({ ...f, ...p.values }))}
            >
              <b>{p.title}</b>
              <span>{p.text}</span>
            </button>
          ))}
        </div>
        <div className="form-grid">
          <Field id="n_flights" label="Arrivals" error={errors.n_flights}>
            {input('n_flights')}
          </Field>
          <Field id="n_airlines" label="Airlines" error={errors.n_airlines}>
            {input('n_airlines')}
          </Field>
          <Field id="n_runways" label="Arrival runways" error={errors.n_runways}>
            {input('n_runways')}
          </Field>
          <Field id="seed" label="Seed" hint="Same seed, same day" error={errors.seed}>
            {input('seed', {}, true)}
          </Field>
          <Field id="load_factor" label="Load factor (%)" hint="Passengers = seats × load factor" error={errors.load_factor}>
            {input('load_factor', { inputMode: 'decimal' }, true)}
          </Field>
          <Field id="historic_share" label="Historic slots (%)" error={errors.historic_share}>
            {input('historic_share', { inputMode: 'decimal' })}
          </Field>
          <Field id="bin_minutes" label="Time bin" error={errors.bin_minutes}>
            <select {...describe('bin_minutes', errors.bin_minutes)} value={form.bin_minutes} onChange={set('bin_minutes')}>
              {[5, 10, 15, 20, 30, 60].map((b) => (
                <option key={b} value={b}>
                  {b} minutes
                </option>
              ))}
            </select>
          </Field>
          <Field id="day_start" label="Day start" error={errors.day_start}>
            <input type="time" {...describe('day_start', errors.day_start)} value={form.day_start} onChange={set('day_start')} />
          </Field>
          <Field id="day_end" label="Day end" error={errors.day_end}>
            <input type="time" {...describe('day_end', errors.day_end)} value={form.day_end} onChange={set('day_end')} />
          </Field>
        </div>
        <div className="actions" style={{ alignItems: 'center' }}>
          <button type="submit" className="btn primary" disabled={busy}>
            {busy ? <span className="spinner" aria-hidden /> : <CalendarClock size={17} aria-hidden />}
            Generate scenario
          </button>
          <button type="button" className="btn" onClick={onCancel} disabled={busy}>
            Cancel
          </button>
        </div>
      </form>
    </section>
  );
}
