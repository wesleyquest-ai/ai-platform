CREATE TABLE portal_audit (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    issuer text NOT NULL, actor text NOT NULL, category text NOT NULL,
    action text NOT NULL, target text NOT NULL, project text,
    changes jsonb NOT NULL DEFAULT '{}', occurred_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX portal_audit_recent ON portal_audit(issuer,occurred_at DESC);
CREATE TABLE portal_groups (
    issuer text NOT NULL, name text NOT NULL, project text NOT NULL,
    role text NOT NULL CHECK(role IN ('developer','viewer')),
    subjects text[] NOT NULL, revision uuid NOT NULL DEFAULT gen_random_uuid(),
    PRIMARY KEY(issuer,name)
);
CREATE VIEW effective_members AS
WITH grants AS (
    SELECT issuer,project,subject,role FROM project_members
    UNION ALL
    SELECT issuer,project,unnest(subjects),role FROM portal_groups
)
SELECT issuer,project,subject,
       CASE WHEN bool_or(role='owner') THEN 'owner'
            WHEN bool_or(role='developer') THEN 'developer' ELSE 'viewer' END AS role
FROM grants GROUP BY issuer,project,subject;

CREATE INDEX workspace_recent ON workspace_operations(issuer,updated_at DESC);
CREATE INDEX service_recent ON service_operations(issuer,updated_at DESC);
CREATE INDEX project_recent ON project_changes(issuer,updated_at DESC);

-- Keep the original feed unchanged for older replicas during rollout.
CREATE VIEW management_activity AS
SELECT * FROM portal_activity
UNION ALL
SELECT a.id,a.issuer,a.actor,coalesce(u.username,'Platform admin'),coalesce(a.project,''),
       'registry','registry',a.action,a.target,NULL,NULL,NULL,'done',NULL,a.occurred_at,a.occurred_at
FROM portal_audit a LEFT JOIN portal_users u ON u.issuer=a.issuer AND u.subject=a.actor
WHERE a.category='registry';
