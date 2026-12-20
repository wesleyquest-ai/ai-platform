ALTER TABLE project_deletions ADD COLUMN storage_approval jsonb NOT NULL DEFAULT '{}'::jsonb;
