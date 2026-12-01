-- The only migration. New visit details go in visits.meta, not new columns.

CREATE TABLE visits (
  id   INTEGER PRIMARY KEY AUTOINCREMENT,
  ts   INTEGER NOT NULL, -- ms since epoch, UTC
  type TEXT NOT NULL,
  bot  TEXT,             -- null for a person
  meta TEXT NOT NULL     -- JSON: path, user agent, operator, category, ...
);

CREATE INDEX visits_ts ON visits (ts);

CREATE TABLE daily_counts (
  day      TEXT NOT NULL, -- UTC YYYY-MM-DD
  category TEXT NOT NULL,
  n        INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, category)
);

CREATE TABLE totals (
  key TEXT PRIMARY KEY, -- "person", "imp:<bot>" or "<operator>/<bot>"
  n   INTEGER NOT NULL DEFAULT 0
);
