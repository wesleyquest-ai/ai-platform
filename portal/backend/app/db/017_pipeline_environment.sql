ALTER TABLE pipeline_operations ADD COLUMN environment text NOT NULL DEFAULT 'dev'
    CHECK (environment IN ('dev', 'prod'));

CREATE OR REPLACE VIEW activity_feed AS
SELECT *,NULL::text AS run_id FROM management_activity
UNION ALL
SELECT id,issuer,actor,username,project,'pipeline','pipeline','run',dag,environment,
       NULL,NULL,phase,failure,started_at,updated_at,run_id
FROM pipeline_operations;
