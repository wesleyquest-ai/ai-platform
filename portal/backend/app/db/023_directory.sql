-- Older accounts stay unknown until their next authenticated portal login.
ALTER TABLE portal_users ADD COLUMN last_login_at timestamptz;
CREATE INDEX portal_group_subjects ON portal_groups USING gin(subjects);
CREATE INDEX pipeline_control_history ON pipeline_releases(issuer,started_at DESC);
