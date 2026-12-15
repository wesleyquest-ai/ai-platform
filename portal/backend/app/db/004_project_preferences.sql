CREATE TABLE project_preferences (
    issuer text NOT NULL,
    subject text NOT NULL,
    project text NOT NULL,
    favorite boolean NOT NULL DEFAULT false,
    visited_at timestamptz,
    PRIMARY KEY (issuer,subject,project),
    FOREIGN KEY (issuer,subject) REFERENCES portal_users(issuer,subject) ON DELETE CASCADE
);
