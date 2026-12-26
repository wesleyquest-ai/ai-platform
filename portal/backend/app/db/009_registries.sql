CREATE TABLE portal_registries (
  issuer text PRIMARY KEY,
  revision bigint NOT NULL DEFAULT 0,
  config jsonb NOT NULL DEFAULT '{"profiles":{}, "projects":{}, "default":""}',
  updated_at timestamptz,
  updated_by text
);
