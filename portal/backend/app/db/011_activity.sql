CREATE TABLE workspace_operations (
    id uuid PRIMARY KEY,
    issuer text NOT NULL,
    actor text NOT NULL,
    username text NOT NULL,
    project text NOT NULL,
    workspace text NOT NULL,
    workspace_id text,
    action text NOT NULL CHECK (action IN ('create','start','restart','stop','delete')),
    phase text NOT NULL DEFAULT 'request',
    failure text,
    started_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX workspace_history ON workspace_operations (issuer,started_at DESC);

-- Only the summary fields belong in the shared feed.
CREATE VIEW portal_activity AS
SELECT o.id,o.issuer,o.actor,coalesce(u.username,'Platform admin') AS username,o.project,
       'project' AS resource,o.kind,o.kind AS action,NULL::text AS service,NULL::text AS environment,
       NULL::text AS workspace,NULL::text AS workspace_id,o.phase,o.failure,o.started_at,o.updated_at
FROM portal_operations o LEFT JOIN portal_users u ON o.issuer=u.issuer AND o.actor=u.subject
UNION ALL
SELECT id,issuer,actor,username,project,'deployment','service',action,service,environment,
       NULL,NULL,phase,failure,started_at,updated_at FROM service_operations
UNION ALL
SELECT id,issuer,actor,username,project,'workspace','workspace',action,NULL,NULL,workspace,
       workspace_id,phase,CASE WHEN phase='request' AND started_at < now()-interval '15 minutes'
       THEN 'Request outcome unknown. Check Workspaces before retrying.' ELSE failure END,
       started_at,updated_at FROM workspace_operations;
