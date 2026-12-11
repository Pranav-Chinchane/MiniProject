/**
 * In-browser stand-in for E1–E4, used only with `npm run dev:mock`.
 * The algorithms here are simple greedy versions so the UI has realistic data to show.
 * They are NOT the real E2 (integer program) or E3 (Hungarian + share constraint).
 */
import { ApiError, defaultMessage } from './errors';
import type {
  Airline,
  CapacityEvent,
  EventInput,
  Flight,
  Metrics,
  Role,
  RunDetail,
  RunInput,
  RunListItem,
  RunSummary,
  Runway,
  Schedule,
  ScheduleEntry,
  ScenarioDetail,
  ScenarioInput,
  ScenarioSummary,
  User,
} from './types';

const USERS: Record<string, { password: string; role: Role }> = {
  coordinator: { password: 'coord123', role: 'COORDINATOR' },
  scheduler: { password: 'sched123', role: 'AIRLINE_SCHEDULER' },
};

const store = {
  scenarios: [] as ScenarioDetail[],
  runs: [] as RunDetail[],
  nextScenario: 1,
  nextRun: 1,
  nextEvent: 1,
  nextSchedule: 1,
};

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// ---------------------------------------------------------------- generator (E1)

function makeRng(seed: number) {
  let s = (seed ^ 0x9e3779b9) >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function fnv1a(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

function airlineCode(i: number) {
  return (i < 26 ? 'X' : 'Y') + String.fromCharCode(65 + (i % 26));
}

function generate(input: ScenarioInput) {
  const r = makeRng(input.seed);
  const gauss = () => (r() + r() + r() + r() - 2) / 0.577;
  const span = input.day_end - input.day_start;
  const peaks = [input.day_start + span * 0.15, input.day_start + span * 0.75];

  const airlines: Airline[] = Array.from({ length: input.n_airlines }, (_, i) => ({
    airline_id: i + 1,
    airline_code: airlineCode(i),
    airline_name: `Airline ${airlineCode(i)}`,
  }));
  const runways: Runway[] = Array.from({ length: input.n_runways }, (_, i) => ({
    runway_id: i + 1,
    runway_name: `RW${String(i + 1).padStart(2, '0')}`,
    declared_rate: [24, 30, 36][Math.floor(r() * 3)],
  }));
  const counters = new Map<number, number>();
  const flights: Flight[] = Array.from({ length: input.n_flights }, (_, i) => {
    const u = r();
    let t = u < 0.4 ? peaks[0] + gauss() * 50 : u < 0.8 ? peaks[1] + gauss() * 50 : input.day_start + r() * span;
    t = Math.min(input.day_end - 1, Math.max(input.day_start, Math.round(t)));
    const c = r();
    const seats = c < 0.3 ? 50 + Math.floor(r() * 41) : c < 0.85 ? 150 + Math.floor(r() * 41) : 250 + Math.floor(r() * 101);
    const airline = airlines[Math.floor(r() * airlines.length)];
    const n = (counters.get(airline.airline_id) ?? 100) + 1;
    counters.set(airline.airline_id, n);
    return {
      flight_id: i + 1,
      airline_id: airline.airline_id,
      flight_number: `${airline.airline_code}${n}`,
      scheduled_arrival: t,
      seats,
      passengers: Math.round(seats * input.load_factor),
      historic: r() < input.historic_share,
    };
  });
  flights.sort((a, b) => a.scheduled_arrival - b.scheduled_arrival || a.flight_number.localeCompare(b.flight_number));
  return { airlines, runways, flights, hash: fnv1a(JSON.stringify({ airlines, runways, flights })) };
}

function summary(s: ScenarioDetail): ScenarioSummary {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { airlines, runways, flights, events, ...rest } = s;
  const first = Math.floor(s.day_start / 60);
  const hourly = Array.from({ length: Math.floor((s.day_end - 1) / 60) - first + 1 }, () => 0);
  for (const f of flights) hourly[Math.floor(f.scheduled_arrival / 60) - first]++;
  return {
    ...rest,
    event_count: events.length,
    run_count: store.runs.filter((r) => r.scenario_id === s.scenario_id).length,
    total_passengers: flights.reduce((n, f) => n + f.passengers, 0),
    hourly_arrivals: hourly,
  };
}

function validateScenario(i: ScenarioInput) {
  const f: Record<string, string> = {};
  if (!Number.isInteger(i.n_flights) || i.n_flights < 1) f.n_flights = 'Must be a whole number above 0.';
  if (!Number.isInteger(i.n_airlines) || i.n_airlines < 1 || i.n_airlines > 52) f.n_airlines = 'Must be between 1 and 52.';
  if (!Number.isInteger(i.n_runways) || i.n_runways < 1) f.n_runways = 'Must be a whole number above 0.';
  if (!Number.isInteger(i.seed) || i.seed < 0) f.seed = 'Must be a whole number, 0 or above.';
  if (!(i.load_factor > 0 && i.load_factor <= 1)) f.load_factor = 'Must be above 0% and at most 100%.';
  if (!(i.historic_share >= 0 && i.historic_share <= 1)) f.historic_share = 'Must be between 0% and 100%.';
  if (!(i.bin_minutes > 0 && 60 % i.bin_minutes === 0)) f.bin_minutes = 'Must divide 60 evenly.';
  if (!(i.day_end > i.day_start)) f.day_end = 'Must be after the day start.';
  if (Object.keys(f).length) throw new ApiError(422, 'Some fields are not valid.', f);
}

function createScenario(input: ScenarioInput): ScenarioDetail {
  validateScenario(input);
  const g = generate(input);
  const twin = store.scenarios.find((s) => s.dataset_hash === g.hash && s.bin_minutes === input.bin_minutes);
  const s: ScenarioDetail = {
    scenario_id: store.nextScenario++,
    ...input,
    dataset_hash: g.hash,
    created_at: new Date().toISOString(),
    identical_to: twin ? twin.identical_to ?? twin.scenario_id : null,
    event_count: 0,
    run_count: 0,
    total_passengers: 0,
    hourly_arrivals: [],
    airlines: g.airlines,
    runways: g.runways,
    flights: g.flights,
    events: [],
  };
  store.scenarios.push(s);
  return s;
}

function addEvent(s: ScenarioDetail, e: EventInput): CapacityEvent {
  const f: Record<string, string> = {};
  const rw = s.runways.find((r) => r.runway_id === e.runway_id);
  if (!rw) f.runway_id = 'Choose a runway from this scenario.';
  if (!(e.start_time >= s.day_start && e.start_time < s.day_end)) f.start_time = 'Must be inside the operating day.';
  if (!(e.end_time > e.start_time)) f.end_time = 'Must be after the start time.';
  else if (e.end_time > s.day_end) f.end_time = 'Must be inside the operating day.';
  if (!Number.isInteger(e.reduced_rate) || e.reduced_rate < 0) f.reduced_rate = 'Must be a whole number, 0 or above.';
  else if (rw && e.reduced_rate > rw.declared_rate) f.reduced_rate = `Cannot be above the declared rate (${rw.declared_rate}/h).`;
  if (Object.keys(f).length) throw new ApiError(422, 'Some fields are not valid.', f);
  const ev: CapacityEvent = { event_id: store.nextEvent++, ...e };
  s.events.push(ev);
  return ev;
}

// ---------------------------------------------------------------- run (E2 + E3 + E4, greedy stand-ins)

const capOf = (rate: number, bin: number) => Math.floor((rate * bin) / 60);

function executeRun(input: RunInput, username: string, rerunOf: number | null): RunDetail {
  const s = store.scenarios.find((x) => x.scenario_id === input.scenario_id);
  if (!s) throw new ApiError(404, 'Scenario not found');
  const event = input.event_id == null ? null : s.events.find((e) => e.event_id === input.event_id) ?? null;
  if (input.event_id != null && !event) throw new ApiError(422, 'Some fields are not valid.', { event_id: 'Event not found in this scenario.' });
  const f: Record<string, string> = {};
  if (!(input.max_delay > 0)) f.max_delay = 'Must be above 0.';
  if (!(input.fairness_tolerance >= 0 && input.fairness_tolerance <= 100)) f.fairness_tolerance = 'Must be between 0 and 100.';
  if (!(input.historic_weight >= 1)) f.historic_weight = 'Must be 1 or more.';
  if (Object.keys(f).length) throw new ApiError(422, 'Some fields are not valid.', f);

  const bin = s.bin_minutes;
  const D = input.max_delay;
  const bStart = (t: number) => s.day_start + t * bin;
  const firstBin = (a: number) => Math.floor((a - s.day_start) / bin);
  const lastArrival = Math.max(...s.flights.map((x) => x.scheduled_arrival));
  const nBins = Math.ceil((lastArrival + D - s.day_start) / bin) + 1;
  const dayBins = Math.ceil((s.day_end - s.day_start) / bin);
  const runways = [...s.runways].sort((a, b) => a.runway_id - b.runway_id);
  const baseCap = (r: Runway) => capOf(r.declared_rate, bin);
  const reduced = (rid: number, t: number) =>
    !!event && event.runway_id === rid && bStart(t) < event.end_time && bStart(t) + bin > event.start_time;
  const capAt = (r: Runway, t: number, withEvent: boolean) =>
    withEvent && reduced(r.runway_id, t) ? capOf(event!.reduced_rate, bin) : baseCap(r);

  const base: SummaryRun = {
    run_id: store.nextRun++,
    scenario_id: s.scenario_id,
    event_id: event?.event_id ?? null,
    username,
    seed: s.seed,
    max_delay: D,
    fairness_tolerance: input.fairness_tolerance,
    historic_weight: input.historic_weight,
    rerun_of: rerunOf,
    reproducible: null,
    created_at: new Date().toISOString(),
  };

  // E2 stand-in: greedy earliest slot, historic flights first on ties.
  const t0 = performance.now();
  const used = runways.map(() => new Array<number>(nBins).fill(0));
  const baseline = new Map<number, ScheduleEntry>();
  const order = [...s.flights].sort(
    (a, b) => a.scheduled_arrival - b.scheduled_arrival || Number(b.historic) - Number(a.historic) || a.flight_number.localeCompare(b.flight_number),
  );
  for (const fl of order) {
    let placed = false;
    for (let t = Math.max(0, firstBin(fl.scheduled_arrival)); t < nBins && !placed; t++) {
      const delay = Math.max(0, bStart(t) - fl.scheduled_arrival);
      if (delay > D) break;
      runways.forEach((r, ri) => {
        if (!placed && used[ri][t] < baseCap(r)) {
          used[ri][t]++;
          baseline.set(fl.flight_id, { flight_id: fl.flight_id, runway_id: r.runway_id, slot_start: bStart(t), delay });
          placed = true;
        }
      });
    }
    if (!placed) {
      return saveRun({
        ...base,
        status: 'FAILED',
        failure_reason: `Baseline infeasible: flight ${fl.flight_number} cannot be placed within the ${D}-minute maximum delay.`,
        scenario: s,
        event,
        affected_flight_ids: [],
        schedules: [],
      });
    }
  }
  const baseEntries = s.flights.map((x) => baseline.get(x.flight_id)!);
  const baseRuntime = performance.now() - t0;
  const baselineSchedule = makeSchedule('BASELINE', baseEntries, s, (r, t) => capAt(r, t, false), dayBins, bStart, baseRuntime, 'OPTIMAL');

  if (!event) {
    return saveRun({
      ...base,
      status: 'BASELINE_ONLY',
      failure_reason: 'RBS needs a capacity-drop event. Only the baseline was run.',
      scenario: s,
      event: null,
      affected_flight_ids: [],
      schedules: [baselineSchedule],
    });
  }

  // E3 stand-in.
  const firstEventBin = Math.max(0, firstBin(event.start_time));
  const affected = baseEntries.filter((e) => {
    const t = Math.round((e.slot_start! - s.day_start) / bin);
    return e.runway_id === event.runway_id && reduced(e.runway_id, t);
  });
  const affectedIds = new Set(affected.map((e) => e.flight_id));
  const freeTemplate = runways.map((r) => Array.from({ length: nBins }, (_, t) => (t >= firstEventBin ? capAt(r, t, true) : 0)));
  for (const e of baseEntries) {
    if (affectedIds.has(e.flight_id)) continue;
    const t = Math.round((e.slot_start! - s.day_start) / bin);
    const ri = runways.findIndex((r) => r.runway_id === e.runway_id);
    if (t >= firstEventBin) freeTemplate[ri][t]--;
  }
  const flightById = new Map(s.flights.map((x) => [x.flight_id, x]));

  const ration = (sorted: Flight[]) => {
    const free = freeTemplate.map((row) => [...row]);
    const out = new Map<number, ScheduleEntry>();
    for (const fl of sorted) {
      let entry: ScheduleEntry = { flight_id: fl.flight_id, runway_id: null, slot_start: null, delay: null };
      search: for (let t = Math.max(firstEventBin, firstBin(fl.scheduled_arrival)); t < nBins; t++) {
        const delay = Math.max(0, bStart(t) - fl.scheduled_arrival);
        if (delay > D) break;
        for (let ri = 0; ri < runways.length; ri++) {
          if (free[ri][t] > 0) {
            free[ri][t]--;
            entry = { flight_id: fl.flight_id, runway_id: runways[ri].runway_id, slot_start: bStart(t), delay };
            break search;
          }
        }
      }
      out.set(fl.flight_id, entry);
    }
    return baseEntries.map((e) => out.get(e.flight_id) ?? e);
  };

  const affectedFlights = affected.map((e) => flightById.get(e.flight_id)!);
  const t1 = performance.now();
  const stdEntries = ration(
    [...affectedFlights].sort((a, b) => a.scheduled_arrival - b.scheduled_arrival || a.flight_number.localeCompare(b.flight_number)),
  );
  const stdRuntime = performance.now() - t1;
  const t2 = performance.now();
  const wEntries = ration(
    [...affectedFlights].sort((a, b) => b.passengers - a.passengers || a.scheduled_arrival - b.scheduled_arrival),
  );
  const wRuntime = performance.now() - t2;

  const capWithEvent = (r: Runway, t: number) => capAt(r, t, true);
  const std = makeSchedule('STANDARD_RBS', stdEntries, s, capWithEvent, dayBins, bStart, stdRuntime, 'COMPLETED');
  const wgt = makeSchedule('WEIGHTED_RBS', wEntries, s, capWithEvent, dayBins, bStart, wRuntime, 'OPTIMAL');
  wgt.metrics!.airline_share_shift = shareShift(stdEntries, wEntries, affectedIds, flightById);
  wgt.flags = ['MOCK_DATA'];

  return saveRun({
    ...base,
    status: 'COMPLETED',
    failure_reason: null,
    scenario: s,
    event,
    affected_flight_ids: [...affectedIds],
    schedules: [baselineSchedule, std, wgt],
  });
}

type SummaryRun = Omit<RunSummary, 'status' | 'failure_reason'>;

function makeSchedule(
  method: Schedule['method'],
  entries: ScheduleEntry[],
  s: ScenarioDetail,
  cap: (r: Runway, t: number) => number,
  dayBins: number,
  _bStart: (t: number) => number,
  runtime: number,
  solverStatus: string,
): Schedule {
  const flightById = new Map(s.flights.map((x) => [x.flight_id, x]));
  const assigned = entries.filter((e) => e.runway_id !== null);
  const perAirline = new Map<number, number>(s.airlines.map((a) => [a.airline_id, 0]));
  let pax = 0;
  for (const e of assigned) {
    const fl = flightById.get(e.flight_id)!;
    pax += fl.passengers * e.delay!;
    perAirline.set(fl.airline_id, (perAirline.get(fl.airline_id) ?? 0) + e.delay!);
  }
  let capacity = 0;
  for (const r of s.runways) for (let t = 0; t < dayBins; t++) capacity += cap(r, t);
  const unassigned = entries.filter((e) => e.runway_id === null);
  const metrics: Metrics = {
    total_flight_delay: assigned.reduce((sum, e) => sum + e.delay!, 0),
    total_passenger_delay: pax,
    max_flight_delay: assigned.reduce((m, e) => Math.max(m, e.delay!), 0),
    runway_utilization: capacity ? Math.round((assigned.length / capacity) * 1000000) / 10000 : 0,
    runtime_ms: Math.max(1, Math.round(runtime)),
    airline_share_shift: null,
    unassigned_count: unassigned.length,
    unassigned_passengers: unassigned.reduce((sum, e) => sum + flightById.get(e.flight_id)!.passengers, 0),
    delay_per_airline: [...perAirline].map(([airline_id, flight_delay]) => ({ airline_id, flight_delay })),
  };
  return {
    schedule_id: store.nextSchedule++,
    method,
    is_valid: true,
    solver_status: solverStatus,
    flags: [],
    entries,
    violations: [],
    metrics,
  };
}

function shareShift(std: ScheduleEntry[], wgt: ScheduleEntry[], affected: Set<number>, flights: Map<number, Flight>) {
  const shares = (entries: ScheduleEntry[]) => {
    const per = new Map<number, number>();
    let total = 0;
    for (const e of entries) {
      if (!affected.has(e.flight_id) || e.delay === null) continue;
      const a = flights.get(e.flight_id)!.airline_id;
      per.set(a, (per.get(a) ?? 0) + e.delay);
      total += e.delay;
    }
    return { per, total };
  };
  const s = shares(std);
  const w = shares(wgt);
  const ids = new Set([...s.per.keys(), ...w.per.keys()]);
  let max = 0;
  for (const id of ids) {
    const a = s.total ? (s.per.get(id) ?? 0) / s.total : 0;
    const b = w.total ? (w.per.get(id) ?? 0) / w.total : 0;
    max = Math.max(max, Math.abs(a - b) * 100);
  }
  return Math.round(max * 100) / 100;
}

function saveRun(run: RunDetail): RunDetail {
  store.runs.push(run);
  return run;
}

function runSummary(r: RunDetail): RunListItem {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { scenario, event, affected_flight_ids, schedules, ...rest } = r;
  const m = (method: string) => schedules.find((s) => s.method === method)?.metrics ?? null;
  const std = m('STANDARD_RBS');
  const wgt = m('WEIGHTED_RBS');
  return {
    ...rest,
    std_passenger_delay: std?.total_passenger_delay ?? null,
    wgt_passenger_delay: wgt?.total_passenger_delay ?? null,
    std_flight_delay: std?.total_flight_delay ?? null,
    wgt_flight_delay: wgt?.total_flight_delay ?? null,
    share_shift: wgt?.airline_share_shift ?? null,
    runtime_ms: schedules.length ? schedules.reduce((n, s) => n + (s.metrics?.runtime_ms ?? 0), 0) : null,
  };
}

function sameResults(a: RunDetail, b: RunDetail) {
  const strip = (r: RunDetail) =>
    JSON.stringify(r.schedules.map((s) => ({ m: s.method, e: s.entries, v: { ...s.metrics, runtime_ms: 0 } })));
  return a.status === b.status && strip(a) === strip(b);
}

// ---------------------------------------------------------------- seed data

function seed() {
  const s = createScenario({
    n_flights: 200,
    n_airlines: 5,
    n_runways: 2,
    seed: 42,
    load_factor: 0.85,
    historic_share: 0.6,
    bin_minutes: 15,
    day_start: 360,
    day_end: 1320,
  });
  const peak = s.day_start + Math.round(((s.day_end - s.day_start) * 0.15) / 15) * 15;
  addEvent(s, { runway_id: 1, start_time: peak - 30, end_time: peak + 30, reduced_rate: 0, reason: 'Runway inspection (closure)' });
  addEvent(s, { runway_id: 2, start_time: peak - 30, end_time: peak + 90, reduced_rate: 12, reason: 'Low visibility' });
  executeRun({ scenario_id: s.scenario_id, event_id: 1, max_delay: 120, fairness_tolerance: 5, historic_weight: 3 }, 'coordinator', null);

  // a few more days of different sizes so list views have something to show
  const extra: [number, number, number, number][] = [
    [80, 3, 1, 7],
    [420, 8, 3, 11],
    [150, 4, 2, 19],
    [260, 6, 2, 23],
    [120, 3, 1, 31],
    [340, 7, 3, 37],
    [200, 5, 2, 43],
    [90, 2, 1, 53],
    [300, 6, 3, 61],
    [180, 5, 2, 71],
    [240, 4, 2, 83],
  ];
  for (const [n_flights, n_airlines, n_runways, sd] of extra) {
    createScenario({ n_flights, n_airlines, n_runways, seed: sd, load_factor: 0.82, historic_share: 0.6, bin_minutes: 15, day_start: 360, day_end: 1320 });
  }
}
seed();

// ---------------------------------------------------------------- router

function userFromToken(token: string | null): User | null {
  if (!token?.startsWith('mock.')) return null;
  const username = token.slice(5);
  const u = USERS[username];
  return u ? { username, role: u.role } : null;
}

export async function mockRequest(method: string, path: string, body: unknown, token: string | null): Promise<unknown> {
  await sleep(method === 'POST' && path === '/runs' ? 900 : 150);
  const [p, query = ''] = path.split('?');

  if (method === 'POST' && p === '/auth/login') {
    const { username, password } = body as { username: string; password: string };
    const u = USERS[username];
    if (!u || u.password !== password) throw new ApiError(401, 'Invalid username or password');
    return { access_token: `mock.${username}`, username, role: u.role };
  }

  const user = userFromToken(token);
  if (!user) throw new ApiError(401, defaultMessage(401));
  const coordOnly = () => {
    if (user.role !== 'COORDINATOR') throw new ApiError(403, defaultMessage(403));
  };
  let m: RegExpExecArray | null;

  if (method === 'GET' && p === '/auth/me') return user;
  if (method === 'GET' && p === '/scenarios') return store.scenarios.map(summary).reverse();
  if (method === 'POST' && p === '/scenarios') {
    coordOnly();
    return summary(createScenario(body as ScenarioInput));
  }
  if ((m = /^\/scenarios\/(\d+)$/.exec(p))) {
    const id = Number(m[1]);
    const s = store.scenarios.find((x) => x.scenario_id === id);
    if (!s) throw new ApiError(404, 'Scenario not found');
    if (method === 'GET') return { ...s, ...summary(s) };
    if (method === 'DELETE') {
      coordOnly();
      const runs = store.runs.filter((r) => r.scenario_id === id).length;
      if (runs && !query.includes('confirm=true')) throw new ApiError(409, `${runs} stored runs would be deleted too.`, {}, { run_count: runs });
      store.scenarios = store.scenarios.filter((x) => x.scenario_id !== id);
      store.runs = store.runs.filter((r) => r.scenario_id !== id);
      return undefined;
    }
  }
  if (method === 'POST' && (m = /^\/scenarios\/(\d+)\/events$/.exec(p))) {
    coordOnly();
    const s = store.scenarios.find((x) => x.scenario_id === Number(m![1]));
    if (!s) throw new ApiError(404, 'Scenario not found');
    addEvent(s, body as EventInput);
    return { ...s, ...summary(s) };
  }
  if (method === 'GET' && p === '/runs') return store.runs.map(runSummary).reverse();
  if (method === 'POST' && p === '/runs') {
    coordOnly();
    return executeRun(body as RunInput, user.username, null);
  }
  if ((m = /^\/runs\/(\d+)(\/rerun)?$/.exec(p))) {
    const run = store.runs.find((r) => r.run_id === Number(m![1]));
    if (!run) throw new ApiError(404, 'Run not found');
    if (method === 'GET' && !m[2]) return run;
    if (method === 'POST' && m[2]) {
      coordOnly();
      if (!store.scenarios.some((s) => s.scenario_id === run.scenario_id)) throw new ApiError(404, 'Run not found');
      const again = executeRun(
        {
          scenario_id: run.scenario_id,
          event_id: run.event_id,
          max_delay: run.max_delay,
          fairness_tolerance: run.fairness_tolerance,
          historic_weight: run.historic_weight,
        },
        user.username,
        run.run_id,
      );
      again.reproducible = sameResults(run, again);
      return again;
    }
  }
  throw new ApiError(404, defaultMessage(404));
}
