CREATE TABLE pipeline_operations (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    issuer text NOT NULL, actor text NOT NULL, username text NOT NULL,
    project text NOT NULL, namespace_uid text NOT NULL, dag text NOT NULL,
    run_id text NOT NULL, phase text NOT NULL DEFAULT 'request', failure text,
    started_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    check_after timestamptz DEFAULT now()+interval '1 minute',
    UNIQUE (issuer,project,namespace_uid,dag,run_id)
);
CREATE INDEX pipeline_checks ON pipeline_operations(issuer,check_after) WHERE check_after IS NOT NULL;
CREATE INDEX pipeline_history ON pipeline_operations(issuer,started_at DESC);

CREATE VIEW activity_feed AS
SELECT *,NULL::text AS run_id FROM management_activity
UNION ALL
SELECT id,issuer,actor,username,project,'pipeline','pipeline','run',dag,'dev',
       NULL,NULL,phase,failure,started_at,updated_at,run_id
FROM pipeline_operations;
