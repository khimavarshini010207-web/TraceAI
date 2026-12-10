-- TRACE AI — Supabase PostgreSQL Schema
-- Run this script once in the Supabase SQL Editor (or psql) before starting
-- the server with DB_DRIVER=supabase and SUPABASE_DB_URL.

BEGIN;

CREATE TABLE IF NOT EXISTS reports (
  id TEXT PRIMARY KEY,
  type TEXT NOT NULL CHECK (type IN ('lost', 'found')),
  item_name TEXT NOT NULL,
  description TEXT NOT NULL,
  category TEXT NOT NULL,
  location TEXT NOT NULL,
  location_zone TEXT NOT NULL,
  event_date TEXT NOT NULL,
  image_url TEXT,
  vision_analysis JSONB,
  status TEXT NOT NULL CHECK (status IN ('open', 'matched', 'claim_pending', 'recovered', 'archived')),
  -- Private fields: strictly server-side only, never serialized in public DTOs
  private_contact JSONB NOT NULL,
  private_verification_notes TEXT,
  is_demo BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_reports_created_at ON reports (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_reports_type_status ON reports (type, status);

CREATE TABLE IF NOT EXISTS matches (
  id TEXT PRIMARY KEY,
  lost_report_id TEXT NOT NULL REFERENCES reports (id) ON DELETE CASCADE,
  found_report_id TEXT NOT NULL REFERENCES reports (id) ON DELETE CASCADE,
  similarity_index INTEGER NOT NULL CHECK (similarity_index BETWEEN 0 AND 100),
  score_breakdown JSONB NOT NULL,
  reasons JSONB NOT NULL DEFAULT '[]'::jsonb,
  uncertainties JSONB NOT NULL DEFAULT '[]'::jsonb,
  agent_summary TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('candidate', 'claim_submitted', 'approved', 'rejected', 'dismissed')),
  is_demo BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_matches_lost_found_pair UNIQUE (lost_report_id, found_report_id)
);

CREATE INDEX IF NOT EXISTS idx_matches_similarity_desc ON matches (similarity_index DESC);
CREATE INDEX IF NOT EXISTS idx_matches_lost_report ON matches (lost_report_id);
CREATE INDEX IF NOT EXISTS idx_matches_found_report ON matches (found_report_id);

CREATE TABLE IF NOT EXISTS claims (
  id TEXT PRIMARY KEY,
  match_id TEXT NOT NULL REFERENCES matches (id) ON DELETE CASCADE,
  lost_report_id TEXT NOT NULL REFERENCES reports (id) ON DELETE CASCADE,
  found_report_id TEXT NOT NULL REFERENCES reports (id) ON DELETE CASCADE,
  -- Private claimant identity & ownership evidence: strictly server-side / admin-only
  claimant_name TEXT NOT NULL,
  claimant_email TEXT NOT NULL,
  claimant_phone TEXT,
  private_evidence TEXT NOT NULL,
  serial_or_unique_id TEXT,
  ai_verification_memo JSONB,
  ai_error TEXT,
  status TEXT NOT NULL CHECK (status IN ('pending_review', 'approved', 'rejected')),
  reviewer_notes TEXT,
  reviewed_at TIMESTAMPTZ,
  is_demo BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_claims_created_at ON claims (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_claims_status ON claims (status);

CREATE TABLE IF NOT EXISTS notifications (
  id TEXT PRIMARY KEY,
  type TEXT NOT NULL CHECK (
    type IN ('candidate_match', 'claim_submitted', 'claim_approved', 'claim_rejected', 'report_logged')
  ),
  title TEXT NOT NULL,
  message TEXT NOT NULL,
  investigation_status TEXT NOT NULL,
  report_id TEXT REFERENCES reports (id) ON DELETE SET NULL,
  match_id TEXT REFERENCES matches (id) ON DELETE SET NULL,
  claim_id TEXT REFERENCES claims (id) ON DELETE SET NULL,
  read BOOLEAN NOT NULL DEFAULT FALSE,
  is_demo BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_notifications_created_at ON notifications (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_notifications_unread ON notifications (read) WHERE read = FALSE;

CREATE TABLE IF NOT EXISTS system_config (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Defense-in-depth: enable Row Level Security on all tables with no anon/public
-- policies so direct Supabase PostgREST client access is blocked by default.
-- Server-side connections via SUPABASE_DB_URL bypass RLS as the DB owner/postgres role.
ALTER TABLE reports ENABLE ROW LEVEL SECURITY;
ALTER TABLE matches ENABLE ROW LEVEL SECURITY;
ALTER TABLE claims ENABLE ROW LEVEL SECURITY;
ALTER TABLE notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE system_config ENABLE ROW LEVEL SECURITY;

COMMIT;
