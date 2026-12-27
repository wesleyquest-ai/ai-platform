ALTER TABLE workspace_operations ADD COLUMN check_after timestamptz;
CREATE INDEX workspace_checks ON workspace_operations (issuer,check_after)
    WHERE phase='verify' AND failure IS NULL;
CREATE INDEX workspace_active ON workspace_operations (issuer,project,actor)
    WHERE phase IN ('request','verify') AND failure IS NULL;
CREATE INDEX service_active ON service_operations (issuer,project,actor)
    WHERE phase <> 'done' AND failure IS NULL;
