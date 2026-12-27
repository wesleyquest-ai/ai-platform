CREATE TABLE pipeline_snapshots (
    issuer text NOT NULL, project text NOT NULL, environment text NOT NULL,
    namespace_uid text NOT NULL, dag text NOT NULL,
    requested_at timestamptz NOT NULL DEFAULT now(),
    check_after timestamptz NOT NULL DEFAULT now(),
    checked_at timestamptz, snapshot jsonb,
    PRIMARY KEY(issuer,project,environment,namespace_uid,dag)
);
CREATE INDEX pipeline_snapshot_due ON pipeline_snapshots(issuer,check_after);

CREATE TABLE pipeline_releases (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    issuer text NOT NULL, actor text NOT NULL, username text NOT NULL,
    project text NOT NULL, namespace_uid text NOT NULL, dag text NOT NULL,
    action text NOT NULL CHECK (action IN ('promote','rollback')),
    target text NOT NULL, revision text NOT NULL, git_commit text,
    phase text NOT NULL DEFAULT 'request', failure text,
    started_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    check_after timestamptz DEFAULT now()+interval '2 minutes'
);
CREATE UNIQUE INDEX pipeline_release_pending ON pipeline_releases(issuer,project,namespace_uid,dag)
    WHERE check_after IS NOT NULL;
CREATE INDEX pipeline_release_due ON pipeline_releases(issuer,check_after) WHERE check_after IS NOT NULL;
CREATE OR REPLACE VIEW activity_feed AS
SELECT *,NULL::text AS run_id FROM management_activity
UNION ALL
SELECT id,issuer,actor,username,project,'pipeline','pipeline','run',dag,environment,
       NULL,NULL,phase,failure,started_at,updated_at,run_id FROM pipeline_operations
UNION ALL
SELECT id,issuer,actor,username,project,'pipeline','pipeline',action,dag,'prod',
       NULL,NULL,phase,failure,started_at,updated_at,NULL FROM pipeline_releases;
