-- Freeze grants until the effective roles have become direct memberships.
LOCK TABLE project_members, portal_groups IN ACCESS EXCLUSIVE MODE;

INSERT INTO project_members (issuer, project, subject, role)
SELECT issuer, project, subject, role FROM effective_members
ON CONFLICT (issuer, project, subject) DO UPDATE SET role = EXCLUDED.role
WHERE project_members.role <> EXCLUDED.role;

DROP VIEW effective_members;
DROP TABLE portal_groups;
