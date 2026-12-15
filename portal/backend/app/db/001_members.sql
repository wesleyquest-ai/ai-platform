CREATE TABLE portal_users (
  issuer text NOT NULL,
  subject text NOT NULL,
  username text NOT NULL,
  PRIMARY KEY (issuer, subject),
  UNIQUE (issuer, username)
);

CREATE TABLE project_members (
  issuer text NOT NULL,
  project text NOT NULL,
  subject text NOT NULL,
  role text NOT NULL CHECK (role IN ('owner', 'developer', 'viewer')),
  PRIMARY KEY (issuer, project, subject),
  FOREIGN KEY (issuer, subject) REFERENCES portal_users (issuer, subject)
);
CREATE INDEX project_members_by_user ON project_members (issuer, subject);

CREATE TABLE membership_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  occurred_at timestamptz NOT NULL DEFAULT now(),
  issuer text NOT NULL,
  project text NOT NULL,
  actor text NOT NULL,
  subject text NOT NULL,
  old_role text,
  new_role text
);
CREATE INDEX membership_history ON membership_events (issuer, project, id DESC);
