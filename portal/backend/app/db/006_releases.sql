CREATE TABLE portal_releases (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    issuer text NOT NULL,
    application text NOT NULL,
    application_uid text NOT NULL,
    actor text NOT NULL,
    username text NOT NULL,
    requested_at timestamptz NOT NULL DEFAULT now(),
    previous_image text NOT NULL,
    target_image text NOT NULL,
    revision text NOT NULL,
    action text NOT NULL CHECK (action IN ('deploy','rollback','retry')),
    submitted boolean NOT NULL DEFAULT false
);
CREATE INDEX portal_release_history ON portal_releases (issuer,application_uid,id DESC);
