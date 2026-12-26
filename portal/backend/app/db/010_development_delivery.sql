CREATE TABLE development_delivery (
    issuer text NOT NULL,
    project text NOT NULL,
    service text NOT NULL,
    uid text NOT NULL,
    repository text NOT NULL,
    tag text NOT NULL,
    configured_by text NOT NULL,
    generation uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
    observed text NOT NULL,
    checked_at timestamptz NOT NULL DEFAULT now(),
    due timestamptz NOT NULL DEFAULT now() + interval '1 minute',
    status text NOT NULL,
    PRIMARY KEY (issuer,project,service)
);
CREATE INDEX development_delivery_due ON development_delivery (issuer,due);
