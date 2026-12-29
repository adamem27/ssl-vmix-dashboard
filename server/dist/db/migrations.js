/**
 * Ordered schema migrations. Never edit a migration that has shipped:
 * add a new entry at the end instead. Applied versions are tracked in `schema_migrations`.
 */
export const migrations = [
    {
        version: 1,
        name: 'initial',
        sql: `
CREATE TABLE settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE events (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  timezone TEXT NOT NULL DEFAULT 'Europe/Warsaw',
  -- Year used to complete source dates that have no year (e.g. "11-06").
  year INTEGER NOT NULL,
  is_active INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE teams (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  code TEXT NOT NULL,
  aliases TEXT NOT NULL DEFAULT '[]',   -- JSON array of strings
  notes TEXT NOT NULL DEFAULT '',
  is_demo INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX teams_code_uq ON teams(code COLLATE NOCASE);

CREATE TABLE sailors (
  id TEXT PRIMARY KEY,
  team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  first_name TEXT NOT NULL DEFAULT '',
  last_name TEXT NOT NULL DEFAULT '',
  name_key TEXT NOT NULL DEFAULT '',     -- normalized "first last" used for matching
  default_position TEXT NOT NULL DEFAULT '',
  default_number TEXT NOT NULL DEFAULT '',
  best_result_1 TEXT NOT NULL DEFAULT '',
  best_result_2 TEXT NOT NULL DEFAULT '',
  source_ref TEXT,                       -- identifier from an external source, if any
  is_demo INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX sailors_team_idx ON sailors(team_id);
CREATE INDEX sailors_name_key_idx ON sailors(team_id, name_key);

-- Spellings seen in a source that an operator confirmed belong to a sailor.
CREATE TABLE sailor_source_aliases (
  team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  name_key TEXT NOT NULL,
  sailor_id TEXT NOT NULL REFERENCES sailors(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  PRIMARY KEY (team_id, name_key)
);

-- One row per filled graphic slot. owner_type: 'team' | 'sailor'.
CREATE TABLE assets (
  id TEXT PRIMARY KEY,
  owner_type TEXT NOT NULL CHECK (owner_type IN ('team','sailor')),
  owner_id TEXT NOT NULL,
  slot TEXT NOT NULL,
  storage_kind TEXT NOT NULL CHECK (storage_kind IN ('upload','path')),
  stored_rel_path TEXT,                  -- relative to the assets dir (uploads only)
  entered_path TEXT,                     -- path typed by the operator (path assets only)
  original_filename TEXT NOT NULL DEFAULT '',
  mime TEXT,
  width INTEGER,
  height INTEGER,
  size_bytes INTEGER,
  checked_at TEXT,
  check_status TEXT NOT NULL DEFAULT 'unverified', -- stored | reachable | unverified | invalid
  check_message TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (owner_type, owner_id, slot)
);

CREATE TABLE fleet_sets (
  id TEXT PRIMARY KEY,
  event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  sort INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE fleets (
  id TEXT PRIMARY KEY,
  fleet_set_id TEXT NOT NULL REFERENCES fleet_sets(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  sort INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- position 1..4. A team appears at most once per fleet set (and so once per fleet).
CREATE TABLE fleet_slots (
  fleet_id TEXT NOT NULL REFERENCES fleets(id) ON DELETE CASCADE,
  fleet_set_id TEXT NOT NULL REFERENCES fleet_sets(id) ON DELETE CASCADE,
  position INTEGER NOT NULL CHECK (position BETWEEN 1 AND 4),
  team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  PRIMARY KEY (fleet_id, position),
  UNIQUE (fleet_set_id, team_id)
);

CREATE TABLE declarations (
  id TEXT PRIMARY KEY,
  event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  declaration_date TEXT NOT NULL,        -- YYYY-MM-DD, the sailing day (not the fetch date)
  origin TEXT NOT NULL CHECK (origin IN ('manual','import')),
  source_ref TEXT,                       -- e.g. detail page URL
  source_posted_raw TEXT,                -- "Posted" value as published (no year)
  source_fetched_at TEXT,                -- last time the source confirmed this declaration
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (event_id, team_id, declaration_date)
);

-- Source values (src_*) are owned by the importer; manual overrides (ovr_*) by the operator.
-- The effective value is COALESCE(ovr, src). Import never writes ovr_* columns.
CREATE TABLE declaration_members (
  id TEXT PRIMARY KEY,
  declaration_id TEXT NOT NULL REFERENCES declarations(id) ON DELETE CASCADE,
  origin TEXT NOT NULL CHECK (origin IN ('manual','import')),
  sort INTEGER NOT NULL DEFAULT 0,
  source_name TEXT,                      -- name exactly as published
  source_key TEXT,                       -- normalized name (identity of an imported row)
  src_position TEXT,
  src_number TEXT,
  in_source INTEGER NOT NULL DEFAULT 1,  -- 0 when the last import no longer lists this row
  sailor_id TEXT REFERENCES sailors(id) ON DELETE SET NULL,
  sailor_locked INTEGER NOT NULL DEFAULT 0, -- 1 = operator chose the sailor; import keeps it
  match_status TEXT NOT NULL DEFAULT 'manual', -- matched | unmatched | ambiguous | manual
  ovr_position TEXT,
  ovr_number TEXT,
  ovr_updated_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX decl_members_decl_idx ON declaration_members(declaration_id);
CREATE UNIQUE INDEX decl_members_source_uq ON declaration_members(declaration_id, source_key) WHERE source_key IS NOT NULL;

CREATE TABLE sync_runs (
  id TEXT PRIMARY KEY,
  trigger TEXT NOT NULL,                 -- auto | manual
  importer TEXT NOT NULL,
  source_url TEXT NOT NULL,
  started_at TEXT NOT NULL,
  finished_at TEXT,
  status TEXT NOT NULL,                  -- running | success | error
  error_message TEXT,
  summary TEXT                           -- JSON ImportSummary
);
CREATE INDEX sync_runs_started_idx ON sync_runs(started_at);
`,
    },
    {
        version: 2,
        name: 'fleet_placeholders',
        sql: `
-- Labels shown in empty fleet places, e.g. "R1 C1" or "DRAW 3" (JSON array of 4 strings).
ALTER TABLE fleets ADD COLUMN placeholders TEXT NOT NULL DEFAULT '[]';
`,
    },
    {
        version: 3,
        name: 'captains_people_schedule',
        sql: `
ALTER TABLE sailors ADD COLUMN is_captain INTEGER NOT NULL DEFAULT 0;

-- Rebuild assets so people (lowerthirds) can own a photo too.
CREATE TABLE assets_v3 (
  id TEXT PRIMARY KEY,
  owner_type TEXT NOT NULL CHECK (owner_type IN ('team','sailor','person')),
  owner_id TEXT NOT NULL,
  slot TEXT NOT NULL,
  storage_kind TEXT NOT NULL CHECK (storage_kind IN ('upload','path')),
  stored_rel_path TEXT,
  entered_path TEXT,
  original_filename TEXT NOT NULL DEFAULT '',
  mime TEXT,
  width INTEGER,
  height INTEGER,
  size_bytes INTEGER,
  checked_at TEXT,
  check_status TEXT NOT NULL DEFAULT 'unverified',
  check_message TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (owner_type, owner_id, slot)
);
INSERT INTO assets_v3 SELECT * FROM assets;
DROP TABLE assets;
ALTER TABLE assets_v3 RENAME TO assets;

-- People shown in lowerthirds: commentators per language and anyone else.
CREATE TABLE people (
  id TEXT PRIMARY KEY,
  event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  name TEXT NOT NULL DEFAULT '',
  role TEXT NOT NULL DEFAULT '',
  language TEXT NOT NULL DEFAULT '',
  title TEXT NOT NULL DEFAULT '',
  sort INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- Day schedule: one row per race or slot.
CREATE TABLE schedule_items (
  id TEXT PRIMARY KEY,
  event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  date TEXT NOT NULL,
  time TEXT NOT NULL DEFAULT '',
  race TEXT NOT NULL DEFAULT '',
  fleet TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX schedule_items_date_idx ON schedule_items(event_id, date, time);
`,
    },
    {
        version: 4,
        name: 'team_nickname',
        sql: `ALTER TABLE teams ADD COLUMN nickname TEXT NOT NULL DEFAULT '';`,
    },
    {
        version: 5,
        name: 'png_generator',
        sql: `
-- Up to three gradient versions per team for generated PNG elements (spec: JSON {angle, stops}).
CREATE TABLE gen_gradients (
  team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  variant INTEGER NOT NULL CHECK (variant BETWEEN 1 AND 3),
  spec TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (team_id, variant)
);

-- PNG elements rendered for every team (spec: JSON size, radius, opacity, stroke, pattern...).
CREATE TABLE gen_templates (
  id TEXT PRIMARY KEY,
  sort INTEGER NOT NULL DEFAULT 0,
  spec TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- Files written to assets/generated, with a hash of what produced them.
CREATE TABLE gen_outputs (
  rel_path TEXT PRIMARY KEY,
  team_id TEXT NOT NULL,
  template_id TEXT NOT NULL,
  hash TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
`,
    },
    {
        version: 6,
        name: 'fleet_size_pb3_ranking_weights',
        sql: `
-- Teams per fleet, set per fleet (was always 4). Slots are rebuilt so positions can go past 4.
ALTER TABLE fleets ADD COLUMN size INTEGER NOT NULL DEFAULT 4;
CREATE TABLE fleet_slots_v6 (
  fleet_id TEXT NOT NULL REFERENCES fleets(id) ON DELETE CASCADE,
  fleet_set_id TEXT NOT NULL REFERENCES fleet_sets(id) ON DELETE CASCADE,
  position INTEGER NOT NULL CHECK (position BETWEEN 1 AND 16),
  team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  PRIMARY KEY (fleet_id, position),
  UNIQUE (fleet_set_id, team_id)
);
INSERT INTO fleet_slots_v6 (fleet_id, fleet_set_id, position, team_id) SELECT fleet_id, fleet_set_id, position, team_id FROM fleet_slots;
DROP TABLE fleet_slots;
ALTER TABLE fleet_slots_v6 RENAME TO fleet_slots;

ALTER TABLE sailors ADD COLUMN best_result_3 TEXT NOT NULL DEFAULT '';

-- Nation ranking: source values from worldofsailors.com, ranking_ovr typed by the operator (NULL = use source).
ALTER TABLE teams ADD COLUMN ranking_src TEXT;
ALTER TABLE teams ADD COLUMN ranking_points_src TEXT;
ALTER TABLE teams ADD COLUMN ranking_ovr TEXT;
ALTER TABLE teams ADD COLUMN ranking_fetched_at TEXT;

-- Declared weights in kg, same src/ovr rule as position and number.
ALTER TABLE declaration_members ADD COLUMN src_weight TEXT;
ALTER TABLE declaration_members ADD COLUMN ovr_weight TEXT;
ALTER TABLE declarations ADD COLUMN src_total_weight TEXT;
`,
    },
    {
        version: 7,
        name: 'graphic sets, line-ups, results',
        sql: `
-- General graphics with several versions (welcome, follow us, tickers, race officials, announcements): one row per version.
CREATE TABLE graphic_sets (
  id TEXT PRIMARY KEY,
  event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  name TEXT NOT NULL DEFAULT '',
  data TEXT NOT NULL DEFAULT '{}',
  sort INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX graphic_sets_kind ON graphic_sets (event_id, kind, sort);

-- Line-up graphic of a team: slots (Helm, Tactician, ...) as JSON; filled by hand or by the sync-from-declaration command.
CREATE TABLE lineups (
  event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  data TEXT NOT NULL DEFAULT '{}',
  synced_at TEXT,
  synced_date TEXT,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (event_id, team_id)
);

-- Overall results of a group (fleet): race scores per team, points and order as JSON.
CREATE TABLE results (
  fleet_id TEXT PRIMARY KEY REFERENCES fleets(id) ON DELETE CASCADE,
  data TEXT NOT NULL DEFAULT '{}',
  updated_at TEXT NOT NULL
);
`,
    },
    {
        version: 8,
        name: 'race results with times at marks',
        sql: `
-- One race of a group: mark names and each team's times at the marks, in finish order, as JSON.
CREATE TABLE race_runs (
  fleet_id TEXT NOT NULL REFERENCES fleets(id) ON DELETE CASCADE,
  race INTEGER NOT NULL,
  data TEXT NOT NULL DEFAULT '{}',
  updated_at TEXT NOT NULL,
  PRIMARY KEY (fleet_id, race)
);
`,
    },
    {
        version: 9,
        name: 'people: name and surname',
        sql: `
-- People: the surname of its own (lt_comm_photo shows Name, then SURNAME); "Jan Kowalski" → Jan / Kowalski.
ALTER TABLE people ADD COLUMN surname TEXT NOT NULL DEFAULT '';
UPDATE people SET surname = trim(substr(name, instr(name, ' ') + 1)), name = substr(name, 1, instr(name, ' ') - 1) WHERE instr(name, ' ') > 0;
`,
    },
    {
        version: 10,
        name: 'a team in its group and in the last chance race',
        sql: `
-- A team once per group (was once per stage): the Last Chance Race of a stage takes teams of its other groups.
CREATE TABLE fleet_slots_v10 (
  fleet_id TEXT NOT NULL REFERENCES fleets(id) ON DELETE CASCADE,
  fleet_set_id TEXT NOT NULL REFERENCES fleet_sets(id) ON DELETE CASCADE,
  position INTEGER NOT NULL CHECK (position BETWEEN 1 AND 16),
  team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  PRIMARY KEY (fleet_id, position),
  UNIQUE (fleet_id, team_id)
);
INSERT INTO fleet_slots_v10 (fleet_id, fleet_set_id, position, team_id) SELECT fleet_id, fleet_set_id, position, team_id FROM fleet_slots;
DROP TABLE fleet_slots;
ALTER TABLE fleet_slots_v10 RENAME TO fleet_slots;
`,
    },
    {
        version: 11,
        name: 'sailors: date of birth and height',
        sql: `
-- From the teams' squad sheets (Teams → Import age & height); the commentator screens show the age, not the date.
ALTER TABLE sailors ADD COLUMN birth_date TEXT NOT NULL DEFAULT '';
ALTER TABLE sailors ADD COLUMN height_cm INTEGER;
`,
    },
    {
        version: 12,
        name: 'age and height rows not matched to a sailor',
        sql: `
-- Rows of the squad sheets the import could not match: matched by hand (remembered for the next import) or ignored.
CREATE TABLE sailor_details_rows (
  id TEXT PRIMARY KEY,
  team_id TEXT REFERENCES teams(id) ON DELETE CASCADE,
  team_label TEXT NOT NULL DEFAULT '',
  first_name TEXT NOT NULL DEFAULT '',
  last_name TEXT NOT NULL DEFAULT '',
  row_key TEXT NOT NULL,
  birth_date TEXT NOT NULL DEFAULT '',
  height_cm INTEGER,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','assigned','ignored')),
  sailor_id TEXT REFERENCES sailors(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (row_key)
);
`,
    },
    {
        version: 13,
        name: 'translated tickers',
        sql: `
-- The bottom ticker's messages in other languages (Show control → Ticker languages): machine translations, kept so a
-- message is translated once, and corrections typed by hand (manual = 1), which a machine translation never replaces.
CREATE TABLE ticker_translations (
  source TEXT NOT NULL,
  lang TEXT NOT NULL,
  text TEXT NOT NULL,
  manual INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (source, lang)
);
`,
    },
    {
        version: 14,
        name: 'race tracking',
        sql: `
-- Race tracking (Tracking section). It uses the dashboard's events, teams (= boats) and groups (fleets = races of a
-- stage); only what tracking adds is stored here. Times are milliseconds since the epoch (UTC).
CREATE TABLE trk_trackers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  key TEXT NOT NULL UNIQUE,              -- IMEI of a device, or import:<event>:<name> for archive data
  label TEXT NOT NULL DEFAULT '',
  kind TEXT NOT NULL DEFAULT 'queclink', -- queclink | archive | phone | other
  last_fix_at INTEGER,
  last_lat REAL,
  last_lon REAL,
  last_battery INTEGER,
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
-- A team's own trackers for the whole event (1 = primary, 2 and 3 = backups); new races start with these.
CREATE TABLE trk_team_trackers (
  event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  slot INTEGER NOT NULL CHECK (slot BETWEEN 1 AND 3),
  tracker_id INTEGER NOT NULL REFERENCES trk_trackers(id) ON DELETE CASCADE,
  PRIMARY KEY (event_id, team_id, slot)
);
-- Buoys, pins and committee boats of an event; tracked ones move (RIBs), fixed ones have lat/lon.
CREATE TABLE trk_marks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'mark',     -- mark | gate | start_pin | committee | finish_pin | finish_boat | spare
  tracker1_id INTEGER REFERENCES trk_trackers(id) ON DELETE SET NULL,
  tracker2_id INTEGER REFERENCES trk_trackers(id) ON DELETE SET NULL,
  lat REAL,
  lon REAL,
  sort INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (event_id, name)
);
-- One race of a group (fleet): race_no 1, 2, 3 … as in the results table.
CREATE TABLE trk_races (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  fleet_id TEXT REFERENCES fleets(id) ON DELETE SET NULL,
  race_no INTEGER NOT NULL DEFAULT 1,
  name TEXT NOT NULL DEFAULT '',
  scheduled_start INTEGER,
  actual_start INTEGER,
  status TEXT NOT NULL DEFAULT 'scheduled', -- scheduled | started | general_recall | postponed | abandoned | finished
  available_from INTEGER,
  ends_at INTEGER,
  circle_m REAL NOT NULL DEFAULT 45,
  upwind_angle REAL NOT NULL DEFAULT 42,
  downwind_angle REAL NOT NULL DEFAULT 144,
  results_sent_at TEXT,
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX trk_races_event_idx ON trk_races(event_id, scheduled_start);
CREATE INDEX trk_races_fleet_idx ON trk_races(fleet_id, race_no);
CREATE TABLE trk_race_boats (
  race_id INTEGER NOT NULL REFERENCES trk_races(id) ON DELETE CASCADE,
  team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  tracker1_id INTEGER REFERENCES trk_trackers(id) ON DELETE SET NULL,
  tracker2_id INTEGER REFERENCES trk_trackers(id) ON DELETE SET NULL,
  tracker3_id INTEGER REFERENCES trk_trackers(id) ON DELETE SET NULL,
  committee_status TEXT,                 -- DNS | DNF | DSQ | DNC | RET | OCS (decided by the committee)
  penalty_s REAL NOT NULL DEFAULT 0,
  penalty_note TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY (race_id, team_id)
);
-- The course of a race in order: start line, marks, gates, finish line; extra_mark = shown only.
CREATE TABLE trk_course_points (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  race_id INTEGER NOT NULL REFERENCES trk_races(id) ON DELETE CASCADE,
  seq INTEGER NOT NULL,
  kind TEXT NOT NULL,                    -- start_line | mark | gate | finish_line | extra_mark
  mark_a_id INTEGER REFERENCES trk_marks(id) ON DELETE SET NULL,
  mark_b_id INTEGER REFERENCES trk_marks(id) ON DELETE SET NULL,
  label TEXT NOT NULL DEFAULT '',
  short_name TEXT NOT NULL DEFAULT '',
  rounding TEXT,                         -- port | starboard | NULL
  circle_m REAL,
  direction TEXT,                        -- lines and gates: any | NULL (course direction)
  show_layline INTEGER NOT NULL DEFAULT 1,
  split_visible INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX trk_course_points_race_idx ON trk_course_points(race_id, seq);
CREATE TABLE trk_positions (
  tracker_id INTEGER NOT NULL,
  t INTEGER NOT NULL,
  lat REAL NOT NULL,
  lon REAL NOT NULL,
  sog_kn REAL,
  cog REAL,
  received_at INTEGER NOT NULL,
  PRIMARY KEY (tracker_id, t)
) WITHOUT ROWID;
CREATE INDEX trk_positions_received_idx ON trk_positions(received_at);
-- Raw tracker messages as received (kept for diagnosis; the oldest are pruned).
CREATE TABLE trk_raw (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  received_at INTEGER NOT NULL,
  tracker_key TEXT,
  remote TEXT NOT NULL DEFAULT '',
  message TEXT NOT NULL
);
CREATE TABLE trk_wind (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  race_id INTEGER NOT NULL REFERENCES trk_races(id) ON DELETE CASCADE,
  at INTEGER NOT NULL,
  direction REAL NOT NULL,
  speed_kn REAL,
  gust_kn REAL,
  note TEXT NOT NULL DEFAULT ''
);
CREATE INDEX trk_wind_race_idx ON trk_wind(race_id, at);
CREATE TABLE trk_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  race_id INTEGER NOT NULL REFERENCES trk_races(id) ON DELETE CASCADE,
  visible_from INTEGER NOT NULL,
  body TEXT NOT NULL,
  level TEXT NOT NULL DEFAULT 'info',
  pinned INTEGER NOT NULL DEFAULT 0
);
-- A passing time set by hand (the tracker missed a mark): waypoint_no counts from 1.
CREATE TABLE trk_passing_overrides (
  race_id INTEGER NOT NULL REFERENCES trk_races(id) ON DELETE CASCADE,
  team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  waypoint_no INTEGER NOT NULL,
  at INTEGER NOT NULL,
  PRIMARY KEY (race_id, team_id, waypoint_no)
);
`,
    },
    {
        version: 15,
        name: 'tracker signals, spare courses, what viewers see',
        sql: `
-- What a tracker last told us, also between positions (heartbeats, status messages).
ALTER TABLE trk_trackers ADD COLUMN last_msg_at INTEGER;
ALTER TABLE trk_trackers ADD COLUMN last_msg_type TEXT;
ALTER TABLE trk_trackers ADD COLUMN last_hdop REAL;
ALTER TABLE trk_trackers ADD COLUMN last_csq INTEGER;       -- mobile signal 0–31 (99 = unknown is stored as NULL)
ALTER TABLE trk_trackers ADD COLUMN model TEXT;
CREATE INDEX trk_raw_key_idx ON trk_raw(tracker_key, id);
-- Courses prepared for a race. The one in use lives in trk_course_points; the others wait here as JSON:
-- points, and the times corrected by hand while that course was in use.
CREATE TABLE trk_courses (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  race_id INTEGER NOT NULL REFERENCES trk_races(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 0,
  points TEXT NOT NULL DEFAULT '[]',
  passings TEXT NOT NULL DEFAULT '[]'
);
CREATE INDEX trk_courses_race_idx ON trk_courses(race_id, id);
-- Layers the operator switched off for the viewers of a race, comma separated.
ALTER TABLE trk_races ADD COLUMN hidden TEXT NOT NULL DEFAULT '';
`,
    },
    {
        version: 16,
        name: 'events with days, buoys as they were in each race',
        sql: `
-- The first day of an event (YYYY-MM-DD in its own time zone) and how many days it lasts.
ALTER TABLE events ADD COLUMN starts_on TEXT;
ALTER TABLE events ADD COLUMN days INTEGER NOT NULL DEFAULT 5;
-- Trackers go on the buoys anew every morning. What a buoy carried in a race that is over is kept here at the first
-- change afterwards, so the race can still be replayed. No row = the buoy as it is now.
CREATE TABLE trk_race_marks (
  race_id INTEGER NOT NULL REFERENCES trk_races(id) ON DELETE CASCADE,
  mark_id INTEGER NOT NULL REFERENCES trk_marks(id) ON DELETE CASCADE,
  tracker1_id INTEGER REFERENCES trk_trackers(id) ON DELETE SET NULL,
  tracker2_id INTEGER REFERENCES trk_trackers(id) ON DELETE SET NULL,
  lat REAL,
  lon REAL,
  PRIMARY KEY (race_id, mark_id)
);
`,
    },
    {
        version: 17,
        name: 'event setup: participants with their settings, the usual course',
        sql: `
-- Teams that take part in an event, also before they are in a group, and what is set for them in that event only.
CREATE TABLE event_teams (
  event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  boat TEXT NOT NULL DEFAULT '',
  color TEXT,
  out INTEGER NOT NULL DEFAULT 0,
  note TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (event_id, team_id)
);
-- The course new races of the event get (JSON of a course template); NULL = the course of the race before.
ALTER TABLE events ADD COLUMN course TEXT;
`,
    },
    {
        version: 18,
        name: 'trackers: SIM card, serial number, state',
        sql: `
-- The number on the sticker is the label; only the IMEI (key) is needed to receive data.
ALTER TABLE trk_trackers ADD COLUMN phone TEXT NOT NULL DEFAULT '';
ALTER TABLE trk_trackers ADD COLUMN iccid TEXT NOT NULL DEFAULT '';       -- number of the SIM card, typed
ALTER TABLE trk_trackers ADD COLUMN iccid_seen TEXT;                      -- the same as the tracker itself reports it
ALTER TABLE trk_trackers ADD COLUMN operator TEXT NOT NULL DEFAULT '';
ALTER TABLE trk_trackers ADD COLUMN pin TEXT NOT NULL DEFAULT '';
ALTER TABLE trk_trackers ADD COLUMN valid_until TEXT;                     -- YYYY-MM-DD, the card or its data plan
ALTER TABLE trk_trackers ADD COLUMN serial TEXT NOT NULL DEFAULT '';
ALTER TABLE trk_trackers ADD COLUMN state TEXT NOT NULL DEFAULT 'ok';     -- ok | repair | lost
`,
    },
    {
        version: 19,
        name: 'trackers: profile (how often they take and send positions)',
        sql: `
ALTER TABLE trk_trackers ADD COLUMN cmd_password TEXT NOT NULL DEFAULT ''; -- '' = the factory password of the model
ALTER TABLE trk_trackers ADD COLUMN collect_s INTEGER;                     -- wanted: a position every ... s
ALTER TABLE trk_trackers ADD COLUMN send_s INTEGER;                        -- wanted: a message every ... s
ALTER TABLE trk_trackers ADD COLUMN profile_state TEXT NOT NULL DEFAULT ''; -- waiting | set | failed | changed
ALTER TABLE trk_trackers ADD COLUMN profile_serial TEXT;                   -- of the command, comes back in the tracker's answer
ALTER TABLE trk_trackers ADD COLUMN profile_sent_at INTEGER;
ALTER TABLE trk_trackers ADD COLUMN profile_tries INTEGER NOT NULL DEFAULT 0;
`,
    },
    {
        version: 20,
        name: 'events: boat class, format and scoring; fleets of up to 30',
        sql: `
-- What an event was before this choice existed: SSL47 in groups, points by place.
ALTER TABLE events ADD COLUMN class_id TEXT NOT NULL DEFAULT 'ssl47';   -- racing/formats.ts CLASSES
ALTER TABLE events ADD COLUMN class_name TEXT NOT NULL DEFAULT '';      -- for a class of its own
ALTER TABLE events ADD COLUMN class_length REAL;
ALTER TABLE events ADD COLUMN format TEXT NOT NULL DEFAULT 'groups';    -- groups | fleet
ALTER TABLE events ADD COLUMN scoring TEXT NOT NULL DEFAULT 'places';   -- places | rrs | tp52
ALTER TABLE event_teams ADD COLUMN country TEXT NOT NULL DEFAULT '';    -- flag of a team whose code is not a country's
CREATE TABLE fleet_slots_v20 (
  fleet_id TEXT NOT NULL REFERENCES fleets(id) ON DELETE CASCADE,
  fleet_set_id TEXT NOT NULL REFERENCES fleet_sets(id) ON DELETE CASCADE,
  position INTEGER NOT NULL CHECK (position BETWEEN 1 AND 30),
  team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  PRIMARY KEY (fleet_id, position),
  UNIQUE (fleet_id, team_id)
);
INSERT INTO fleet_slots_v20 (fleet_id, fleet_set_id, position, team_id) SELECT fleet_id, fleet_set_id, position, team_id FROM fleet_slots;
DROP TABLE fleet_slots;
ALTER TABLE fleet_slots_v20 RENAME TO fleet_slots;
`,
    },
    {
        version: 21,
        name: 'races: trackers and buoys changed while a race is on',
        sql: `
-- What a boat or a buoy of a race had until that moment; from it on, its settings of now count. In order of time.
CREATE TABLE trk_swaps (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  race_id INTEGER NOT NULL REFERENCES trk_races(id) ON DELETE CASCADE,
  team_id TEXT REFERENCES teams(id) ON DELETE CASCADE,
  mark_id INTEGER REFERENCES trk_marks(id) ON DELETE CASCADE,
  until INTEGER NOT NULL,
  tracker1_id INTEGER REFERENCES trk_trackers(id) ON DELETE SET NULL,
  tracker2_id INTEGER REFERENCES trk_trackers(id) ON DELETE SET NULL,
  tracker3_id INTEGER REFERENCES trk_trackers(id) ON DELETE SET NULL,
  lat REAL,
  lon REAL
);
CREATE INDEX trk_swaps_race_idx ON trk_swaps(race_id, until);
`,
    },
    {
        version: 22,
        name: 'events: where the race is sailed, and the course of the test race',
        sql: `
ALTER TABLE events ADD COLUMN area TEXT;         -- { w, s, e, n } in degrees: the 3D makes its shore from it
ALTER TABLE events ADD COLUMN test_course TEXT;  -- marks, wind and laps of the test race (racing/testRace.ts)
`,
    },
];
