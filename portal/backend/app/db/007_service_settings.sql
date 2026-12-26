ALTER TABLE portal_releases DROP CONSTRAINT portal_releases_action_check;
ALTER TABLE portal_releases ADD CONSTRAINT portal_releases_action_check
    CHECK (action IN ('deploy', 'rollback', 'retry', 'configure', 'delete'));
