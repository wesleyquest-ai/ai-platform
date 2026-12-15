CREATE TABLE project_deletions (
    issuer text NOT NULL,
    project text NOT NULL,
    actor text NOT NULL,
    namespace_uid text NOT NULL,
    definition jsonb NOT NULL,
    phase text NOT NULL CHECK (phase IN ('freeze','drain','release','purge','verify','done')),
    failure text,
    revision text,
    attempts integer NOT NULL DEFAULT 1,
    started_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    deadline timestamptz NOT NULL DEFAULT now() + interval '15 minutes',
    PRIMARY KEY (issuer,project)
);
CREATE TABLE deletion_events (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    issuer text NOT NULL,
    project text NOT NULL,
    actor text NOT NULL,
    phase text NOT NULL,
    detail text,
    revision text,
    occurred_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX deletion_events_issuer ON deletion_events (issuer,id DESC);
