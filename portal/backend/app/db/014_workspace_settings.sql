ALTER TABLE workspace_operations
    DROP CONSTRAINT workspace_operations_action_check,
    ADD CONSTRAINT workspace_operations_action_check
        CHECK (action IN ('create','start','restart','stop','delete','configure'));
