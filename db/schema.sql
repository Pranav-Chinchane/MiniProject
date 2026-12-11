-- SQLite schema. Every connection must run PRAGMA foreign_keys=ON (services/common/db.py does).
-- Times are integer minutes from midnight. E1 owns the scenario tables, E4 owns users and runs.

CREATE TABLE IF NOT EXISTS scenario (
    scenario_id     INTEGER PRIMARY KEY AUTOINCREMENT,
    seed            INTEGER NOT NULL CHECK (seed >= 0),
    n_flights       INTEGER NOT NULL CHECK (n_flights > 0),
    n_airlines      INTEGER NOT NULL CHECK (n_airlines > 0),
    n_runways       INTEGER NOT NULL CHECK (n_runways > 0),
    load_factor     REAL    NOT NULL CHECK (load_factor > 0 AND load_factor <= 1),
    historic_share  REAL    NOT NULL CHECK (historic_share >= 0 AND historic_share <= 1),
    bin_minutes     INTEGER NOT NULL CHECK (bin_minutes > 0 AND 60 % bin_minutes = 0),
    day_start       INTEGER NOT NULL CHECK (day_start >= 0 AND day_start < 1440),
    day_end         INTEGER NOT NULL CHECK (day_end <= 1440),
    dataset_hash    TEXT    NOT NULL,
    created_at      TEXT    NOT NULL,
    CHECK (day_end > day_start)
);

CREATE TABLE IF NOT EXISTS airline (
    airline_id    INTEGER PRIMARY KEY AUTOINCREMENT,
    scenario_id   INTEGER NOT NULL REFERENCES scenario(scenario_id) ON DELETE CASCADE,
    airline_code  TEXT    NOT NULL,
    airline_name  TEXT    NOT NULL,
    UNIQUE (scenario_id, airline_code),
    UNIQUE (scenario_id, airline_id)
);

CREATE TABLE IF NOT EXISTS runway (
    runway_id      INTEGER PRIMARY KEY AUTOINCREMENT,
    scenario_id    INTEGER NOT NULL REFERENCES scenario(scenario_id) ON DELETE CASCADE,
    runway_name    TEXT    NOT NULL,
    declared_rate  INTEGER NOT NULL CHECK (declared_rate > 0),
    UNIQUE (scenario_id, runway_name),
    UNIQUE (scenario_id, runway_id)
);

CREATE TABLE IF NOT EXISTS flight (
    flight_id          INTEGER PRIMARY KEY AUTOINCREMENT,
    scenario_id        INTEGER NOT NULL REFERENCES scenario(scenario_id) ON DELETE CASCADE,
    airline_id         INTEGER NOT NULL,
    flight_number      TEXT    NOT NULL,
    scheduled_arrival  INTEGER NOT NULL CHECK (scheduled_arrival >= 0 AND scheduled_arrival < 1440),
    seats              INTEGER NOT NULL CHECK (seats > 0),
    passengers         INTEGER NOT NULL CHECK (passengers >= 0),
    historic           INTEGER NOT NULL CHECK (historic IN (0, 1)),
    CHECK (passengers <= seats),
    UNIQUE (scenario_id, flight_number),
    -- the airline must belong to the same scenario
    FOREIGN KEY (scenario_id, airline_id) REFERENCES airline (scenario_id, airline_id)
);

CREATE TABLE IF NOT EXISTS capacity_event (
    event_id      INTEGER PRIMARY KEY AUTOINCREMENT,
    scenario_id   INTEGER NOT NULL REFERENCES scenario(scenario_id) ON DELETE CASCADE,
    runway_id     INTEGER NOT NULL,
    start_time    INTEGER NOT NULL,
    end_time      INTEGER NOT NULL,
    reduced_rate  INTEGER NOT NULL CHECK (reduced_rate >= 0),
    reason        TEXT    NOT NULL DEFAULT '',
    CHECK (end_time > start_time),
    FOREIGN KEY (scenario_id, runway_id) REFERENCES runway (scenario_id, runway_id)
);

CREATE TABLE IF NOT EXISTS user_account (
    username       TEXT PRIMARY KEY,
    password_hash  TEXT NOT NULL,
    role           TEXT NOT NULL CHECK (role IN ('COORDINATOR', 'AIRLINE_SCHEDULER'))
);

CREATE TABLE IF NOT EXISTS run (
    run_id              INTEGER PRIMARY KEY AUTOINCREMENT,
    username            TEXT    NOT NULL REFERENCES user_account(username),
    scenario_id         INTEGER NOT NULL REFERENCES scenario(scenario_id) ON DELETE CASCADE,
    event_id            INTEGER REFERENCES capacity_event(event_id) ON DELETE CASCADE,
    rerun_of            INTEGER REFERENCES run(run_id) ON DELETE SET NULL,
    seed                INTEGER NOT NULL,
    max_delay           INTEGER NOT NULL CHECK (max_delay > 0),
    fairness_tolerance  REAL    NOT NULL CHECK (fairness_tolerance >= 0 AND fairness_tolerance <= 100),
    historic_weight     REAL    NOT NULL CHECK (historic_weight >= 1),
    status              TEXT    NOT NULL CHECK (status IN ('COMPLETED', 'FAILED', 'BASELINE_ONLY')),
    failure_reason      TEXT,
    reproducible        INTEGER CHECK (reproducible IN (0, 1)),
    affected_flight_ids TEXT    NOT NULL DEFAULT '[]',
    created_at          TEXT    NOT NULL
);

CREATE TABLE IF NOT EXISTS schedule (
    schedule_id    INTEGER PRIMARY KEY AUTOINCREMENT,
    run_id         INTEGER NOT NULL REFERENCES run(run_id) ON DELETE CASCADE,
    method         TEXT    NOT NULL CHECK (method IN ('BASELINE', 'STANDARD_RBS', 'WEIGHTED_RBS')),
    is_valid       INTEGER NOT NULL CHECK (is_valid IN (0, 1)),
    solver_status  TEXT    NOT NULL,
    flags          TEXT    NOT NULL DEFAULT '[]',
    UNIQUE (run_id, method)
);

CREATE TABLE IF NOT EXISTS schedule_entry (
    schedule_id  INTEGER NOT NULL REFERENCES schedule(schedule_id) ON DELETE CASCADE,
    flight_id    INTEGER NOT NULL,
    runway_id    INTEGER,            -- NULL = unassigned
    slot_start   INTEGER,
    delay        INTEGER,
    PRIMARY KEY (schedule_id, flight_id)
);

CREATE TABLE IF NOT EXISTS violation (
    violation_id  INTEGER PRIMARY KEY AUTOINCREMENT,
    schedule_id   INTEGER NOT NULL REFERENCES schedule(schedule_id) ON DELETE CASCADE,
    rule_code     TEXT    NOT NULL CHECK (rule_code IN ('ONE_SLOT', 'BEFORE_SCHEDULED', 'CAPACITY', 'CLOSED_RUNWAY', 'MAX_DELAY', 'UNKNOWN_REF')),
    flight_id     INTEGER,
    runway_id     INTEGER,
    detail        TEXT    NOT NULL
);

CREATE TABLE IF NOT EXISTS metrics (
    schedule_id            INTEGER PRIMARY KEY REFERENCES schedule(schedule_id) ON DELETE CASCADE,
    total_flight_delay     INTEGER NOT NULL,
    total_passenger_delay  INTEGER NOT NULL,
    max_flight_delay       INTEGER NOT NULL,
    runway_utilization     REAL    NOT NULL,
    runtime_ms             INTEGER NOT NULL,
    airline_share_shift    REAL,
    unassigned_count       INTEGER NOT NULL,
    unassigned_passengers  INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS metrics_airline_delay (
    schedule_id   INTEGER NOT NULL REFERENCES schedule(schedule_id) ON DELETE CASCADE,
    airline_id    INTEGER NOT NULL,
    flight_delay  INTEGER NOT NULL,
    PRIMARY KEY (schedule_id, airline_id)
);

CREATE INDEX IF NOT EXISTS ix_flight_scenario ON flight (scenario_id);
CREATE INDEX IF NOT EXISTS ix_run_scenario ON run (scenario_id);
CREATE INDEX IF NOT EXISTS ix_schedule_run ON schedule (run_id);
