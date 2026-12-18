-- Salvage local database, M1 tables (Spec, Data model). Raw records kept as JSON beside the
-- few columns the rules need. Times are ISO 8601 UTC text. Money is whole pence (columns end _pence).

CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT);

CREATE TABLE IF NOT EXISTS sync_runs (
  id INTEGER PRIMARY KEY, source TEXT NOT NULL, started_at TEXT NOT NULL, finished_at TEXT,
  status TEXT NOT NULL DEFAULT 'running', cursor_json TEXT, records INTEGER NOT NULL DEFAULT 0,
  tokens_used INTEGER NOT NULL DEFAULT 0, error TEXT,
  stopped_at TEXT -- when it last stopped; budget_429 holds until the next day, cloudflare_403 for 24 h
);

-- Pipedrive API tokens we spent per calendar day (UTC), for our own cap.
CREATE TABLE IF NOT EXISTS sync_spend (day TEXT PRIMARY KEY, tokens INTEGER NOT NULL DEFAULT 0);

CREATE TABLE IF NOT EXISTS deals (
  id INTEGER PRIMARY KEY, title TEXT, org_id INTEGER, person_id INTEGER, owner_id INTEGER, pipeline_id INTEGER, stage_id INTEGER,
  status TEXT NOT NULL, value REAL, currency TEXT, lost_reason TEXT, lost_time TEXT, won_time TEXT, close_time TEXT,
  stage_change_time TEXT, expected_close_date TEXT, add_time TEXT, update_time TEXT, origin TEXT, channel TEXT,
  channel_id TEXT, source_lead_id TEXT, label_ids TEXT, last_incoming_mail_time TEXT, last_outgoing_mail_time TEXT,
  email_messages_count INTEGER, is_archived INTEGER NOT NULL DEFAULT 0, is_deleted INTEGER NOT NULL DEFAULT 0, raw_json TEXT,
  seen_run INTEGER
);
CREATE INDEX IF NOT EXISTS deals_org ON deals(org_id);

CREATE TABLE IF NOT EXISTS deal_snapshots (
  snapshot_date TEXT NOT NULL, deal_id INTEGER NOT NULL, status TEXT, stage_id INTEGER, value REAL, lost_reason TEXT,
  PRIMARY KEY (snapshot_date, deal_id)
);
CREATE TABLE IF NOT EXISTS deal_events (deal_id INTEGER NOT NULL, field TEXT NOT NULL, old TEXT, new TEXT, seen_on TEXT NOT NULL);

CREATE TABLE IF NOT EXISTS activities (
  id INTEGER PRIMARY KEY, deal_id INTEGER, lead_id TEXT, person_id INTEGER, org_id INTEGER, owner_id INTEGER, type TEXT,
  subject TEXT, done INTEGER NOT NULL DEFAULT 0, due_date TEXT, marked_as_done_time TEXT, add_time TEXT, update_time TEXT, note TEXT,
  seen_run INTEGER
);
CREATE INDEX IF NOT EXISTS activities_deal ON activities(deal_id);

CREATE TABLE IF NOT EXISTS notes (
  id INTEGER PRIMARY KEY, deal_id INTEGER, lead_id TEXT, person_id INTEGER, org_id INTEGER, content TEXT, add_time TEXT, update_time TEXT,
  seen_run INTEGER
);
CREATE INDEX IF NOT EXISTS notes_deal ON notes(deal_id);

CREATE TABLE IF NOT EXISTS leads (
  id TEXT PRIMARY KEY, title TEXT, owner_id INTEGER, person_id INTEGER, org_id INTEGER, value REAL, currency TEXT, origin TEXT,
  channel TEXT, label_ids TEXT, add_time TEXT, update_time TEXT, is_archived INTEGER NOT NULL DEFAULT 0, deal_id INTEGER
);

CREATE TABLE IF NOT EXISTS people (
  id INTEGER PRIMARY KEY, name TEXT, emails TEXT, org_id INTEGER, label_ids TEXT, marketing_status TEXT, raw_json TEXT,
  country TEXT, seen_run INTEGER
);
CREATE TABLE IF NOT EXISTS orgs (id INTEGER PRIMARY KEY, name TEXT, label_ids TEXT, raw_json TEXT, country TEXT, seen_run INTEGER);
CREATE TABLE IF NOT EXISTS stages (id INTEGER PRIMARY KEY, pipeline_id INTEGER, name TEXT, order_nr INTEGER, seen_run INTEGER);
CREATE TABLE IF NOT EXISTS users (id INTEGER PRIMARY KEY, name TEXT, active INTEGER NOT NULL DEFAULT 1, seen_run INTEGER);

-- HubSpot, Attio and Close ids mapped to local whole numbers (server/crm/ids.js).
CREATE TABLE IF NOT EXISTS crm_ids (id INTEGER PRIMARY KEY, crm TEXT NOT NULL, kind TEXT NOT NULL, ext TEXT NOT NULL, UNIQUE (crm, kind, ext));

-- "Not right?" answers, kept by record and rule so the next scan keeps them (findings are per scan).
CREATE TABLE IF NOT EXISTS dismissals (
  entity_key TEXT NOT NULL, rule_id TEXT NOT NULL, reason TEXT NOT NULL, finding_id INTEGER, scan_id INTEGER, at TEXT,
  PRIMARY KEY (entity_key, rule_id)
);

CREATE TABLE IF NOT EXISTS changelog_items (id INTEGER PRIMARY KEY, shipped_on TEXT, title TEXT, body TEXT);
CREATE TABLE IF NOT EXISTS features (id INTEGER PRIMARY KEY, name TEXT, aliases_json TEXT, shipped_on TEXT, approved INTEGER NOT NULL DEFAULT 0);

CREATE TABLE IF NOT EXISTS settings_versions (version INTEGER PRIMARY KEY, json TEXT NOT NULL, diff TEXT, approved_at TEXT, sift_result TEXT);

CREATE TABLE IF NOT EXISTS scans (
  id INTEGER PRIMARY KEY, run_at TEXT NOT NULL, as_of TEXT NOT NULL, settings_version INTEGER, headline_idle_pence INTEGER,
  headline_leaking_pence INTEGER, untracked_pence INTEGER, sift_passed INTEGER,
  meta_json TEXT -- counts only: email coverage, sellers seen, sources, demo flag, feature warnings
);
CREATE TABLE IF NOT EXISTS findings (
  id INTEGER PRIMARY KEY, scan_id INTEGER NOT NULL, rule_id TEXT NOT NULL, entity_key TEXT NOT NULL, bucket TEXT NOT NULL,
  value_pence INTEGER NOT NULL, confidence TEXT, evidence_json TEXT, inferred INTEGER NOT NULL DEFAULT 0, dismissed_reason TEXT,
  UNIQUE (scan_id, entity_key)
);

CREATE TABLE IF NOT EXISTS suppressions (
  id INTEGER PRIMARY KEY, person_id INTEGER, org_id INTEGER, email TEXT, reason TEXT, source TEXT, added_on TEXT, removed_on TEXT
);

-- v2 write-back (behind SALVAGE_V2_WRITES). One row per proposed follow-up task.
CREATE TABLE IF NOT EXISTS actions (
  id TEXT PRIMARY KEY, scan_id INTEGER, finding_id INTEGER, entity_key TEXT NOT NULL, rule_id TEXT NOT NULL,
  deal_id INTEGER NOT NULL, owner_id INTEGER, person_id INTEGER, value_pence INTEGER NOT NULL DEFAULT 0,
  kind TEXT NOT NULL DEFAULT 'task', source TEXT NOT NULL, why_now TEXT NOT NULL, draft TEXT,
  state TEXT NOT NULL, reason TEXT, flags_json TEXT, request_json TEXT, request_hash TEXT, nonce TEXT,
  preview_day TEXT, due_date TEXT, pipedrive_id INTEGER, pipedrive_update_time TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS actions_deal ON actions(deal_id);
-- Append-only: the code has no UPDATE or DELETE on this table (a test checks).
CREATE TABLE IF NOT EXISTS ledger (
  id INTEGER PRIMARY KEY, action_id TEXT NOT NULL, call TEXT NOT NULL, request_json TEXT, response_json TEXT,
  undo_json TEXT, said_yes TEXT, at TEXT NOT NULL
);
