CREATE TABLE portal_background_jobs (
    issuer text NOT NULL,
    job text NOT NULL,
    owner uuid NOT NULL,
    due_at timestamptz NOT NULL,
    last_success_at timestamptz,
    PRIMARY KEY (issuer, job)
);
