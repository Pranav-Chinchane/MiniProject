// API contract for the public orchestrator API (request and response types).

export type Role = 'COORDINATOR' | 'AIRLINE_SCHEDULER';

export interface User {
  username: string;
  role: Role;
}

export interface LoginResponse extends User {
  access_token: string;
}

export interface Airline {
  airline_id: number;
  airline_code: string;
  airline_name: string;
}

export interface Runway {
  runway_id: number;
  runway_name: string;
  declared_rate: number; // arrivals per hour
}

export interface Flight {
  flight_id: number;
  airline_id: number;
  flight_number: string;
  scheduled_arrival: number; // minutes from midnight
  seats: number;
  passengers: number;
  historic: boolean;
}

export interface CapacityEvent {
  event_id: number;
  runway_id: number;
  start_time: number;
  end_time: number;
  reduced_rate: number; // 0 = closed
  reason: string;
}

export interface ScenarioSummary {
  scenario_id: number;
  seed: number;
  n_flights: number;
  n_airlines: number;
  n_runways: number;
  load_factor: number; // 0..1
  historic_share: number; // 0..1
  bin_minutes: number;
  day_start: number;
  day_end: number;
  dataset_hash: string;
  created_at: string;
  identical_to: number | null;
  event_count: number;
  run_count: number;
  total_passengers: number;
  hourly_arrivals: number[]; // arrivals per clock hour across the operating day
}

export interface ScenarioDetail extends ScenarioSummary {
  airlines: Airline[];
  runways: Runway[];
  flights: Flight[];
  events: CapacityEvent[];
}

export interface ScenarioInput {
  n_flights: number;
  n_airlines: number;
  n_runways: number;
  seed: number;
  load_factor: number;
  historic_share: number;
  bin_minutes: number;
  day_start: number;
  day_end: number;
}

export interface EventInput {
  runway_id: number;
  start_time: number;
  end_time: number;
  reduced_rate: number;
  reason: string;
}

export type Method = 'BASELINE' | 'STANDARD_RBS' | 'WEIGHTED_RBS';
export type RunStatus = 'COMPLETED' | 'FAILED' | 'BASELINE_ONLY';

export interface Violation {
  rule_code: 'ONE_SLOT' | 'BEFORE_SCHEDULED' | 'CAPACITY' | 'CLOSED_RUNWAY' | 'MAX_DELAY' | 'UNKNOWN_REF';
  flight_id: number | null;
  runway_id: number | null;
  detail: string;
}

export interface ScheduleEntry {
  flight_id: number;
  runway_id: number | null; // null = unassigned
  slot_start: number | null;
  delay: number | null;
}

export interface AirlineDelay {
  airline_id: number;
  flight_delay: number;
}

export interface Metrics {
  total_flight_delay: number;
  total_passenger_delay: number;
  max_flight_delay: number;
  runway_utilization: number; // percent
  runtime_ms: number;
  airline_share_shift: number | null; // percentage points, weighted RBS only
  unassigned_count: number;
  unassigned_passengers: number;
  delay_per_airline: AirlineDelay[];
}

export interface Schedule {
  schedule_id: number;
  method: Method;
  is_valid: boolean;
  solver_status: string;
  flags: string[];
  entries: ScheduleEntry[];
  violations: Violation[];
  metrics: Metrics | null;
}

export interface RunSummary {
  run_id: number;
  scenario_id: number;
  event_id: number | null;
  username: string;
  seed: number;
  max_delay: number;
  fairness_tolerance: number;
  historic_weight: number;
  status: RunStatus;
  failure_reason: string | null;
  rerun_of: number | null;
  reproducible: boolean | null;
  created_at: string;
}

/** List rows also carry the headline numbers (null when a method did not run). */
export interface RunListItem extends RunSummary {
  std_passenger_delay: number | null;
  wgt_passenger_delay: number | null;
  std_flight_delay: number | null;
  wgt_flight_delay: number | null;
  share_shift: number | null;
  runtime_ms: number | null;
}

export interface RunDetail extends RunSummary {
  scenario: ScenarioDetail;
  event: CapacityEvent | null;
  affected_flight_ids: number[];
  schedules: Schedule[];
}

export interface RunInput {
  scenario_id: number;
  event_id: number | null;
  max_delay: number;
  fairness_tolerance: number;
  historic_weight: number;
}
