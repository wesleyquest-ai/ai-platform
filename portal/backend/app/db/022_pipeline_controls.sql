ALTER TABLE pipeline_releases
    ADD COLUMN environment text NOT NULL DEFAULT 'prod' CHECK (environment IN ('dev','prod')),
    DROP CONSTRAINT pipeline_releases_action_check,
    ADD CHECK (action IN ('promote','rollback','pause','resume','delete'));
CREATE OR REPLACE VIEW activity_feed AS
SELECT *,NULL::text AS run_id FROM management_activity
UNION ALL
SELECT id,issuer,actor,username,project,'pipeline','pipeline','run',dag,environment,
       NULL,NULL,phase,failure,started_at,updated_at,run_id FROM pipeline_operations
UNION ALL
SELECT id,issuer,actor,username,project,'pipeline','pipeline',action,dag,environment,
       NULL,NULL,phase,failure,started_at,updated_at,NULL FROM pipeline_releases;
