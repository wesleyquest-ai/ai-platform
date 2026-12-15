ALTER TABLE project_deletions ADD COLUMN operation_id uuid NOT NULL DEFAULT gen_random_uuid() UNIQUE;
ALTER TABLE deletion_events ADD COLUMN calls jsonb NOT NULL DEFAULT '[]';
CREATE INDEX deletion_timeline ON deletion_events (issuer,project,id);

CREATE TABLE project_changes (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    issuer text NOT NULL,
    project text NOT NULL,
    actor text NOT NULL,
    kind text NOT NULL CHECK (kind IN ('create','update')),
    definition jsonb NOT NULL,
    phase text NOT NULL DEFAULT 'commit' CHECK (phase IN ('commit','sync','done')),
    revision text,
    failure text,
    started_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX change_queue ON project_changes (issuer,updated_at)
    WHERE phase <> 'done' AND failure IS NULL;
CREATE INDEX change_history ON project_changes (issuer,started_at DESC);
CREATE TABLE change_events (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    operation_id uuid REFERENCES project_changes NOT NULL,
    phase text NOT NULL,
    detail text,
    revision text,
    calls jsonb NOT NULL DEFAULT '[]',
    occurred_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX change_timeline ON change_events (operation_id,id);

CREATE VIEW portal_operations AS
SELECT id,issuer,project,actor,kind,phase,revision,failure,started_at,updated_at FROM project_changes
UNION ALL
SELECT operation_id,issuer,project,actor,'delete',phase,revision,failure,started_at,updated_at
FROM project_deletions;
