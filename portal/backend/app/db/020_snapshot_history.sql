ALTER TABLE pipeline_snapshots ADD COLUMN observed_at timestamptz, ADD COLUMN observed_state text;
UPDATE pipeline_snapshots SET observed_at=checked_at, observed_state=snapshot#>>'{runs,0,state}'
WHERE snapshot IS NOT NULL;
