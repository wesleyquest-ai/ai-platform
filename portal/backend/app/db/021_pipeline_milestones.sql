ALTER TABLE pipeline_releases ADD COLUMN milestones jsonb NOT NULL DEFAULT '[]'::jsonb;
