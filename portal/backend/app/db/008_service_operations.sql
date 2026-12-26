CREATE TABLE service_operations (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    issuer text NOT NULL,
    actor text NOT NULL,
    username text NOT NULL,
    project text NOT NULL,
    environment text NOT NULL,
    service text NOT NULL,
    action text NOT NULL,
    target jsonb NOT NULL,
    phase text NOT NULL DEFAULT 'commit',
    revision text,
    failure text,
    resources jsonb NOT NULL DEFAULT '{}',
    events jsonb NOT NULL DEFAULT '[]',
    started_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    checked_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX service_queue ON service_operations (issuer,checked_at)
    WHERE failure IS NULL AND phase <> 'done';
CREATE INDEX service_history ON service_operations (issuer,started_at DESC);
