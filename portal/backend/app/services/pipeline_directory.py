"""Aggregate only authorized DAGs, loading full run history for the visible rows."""

from .pipeline_monitor import health, request_snapshots

# Use a single statement so counts and the displayed page reflect the same observations.
DIRECTORY = """
WITH catalog AS MATERIALIZED (
  SELECT * FROM unnest(%(projects)s::text[],%(envs)s::text[],%(uids)s::text[],%(dags)s::text[])
    AS k(project,environment,namespace_uid,dag)
), observations AS (
  SELECT project,dag,environment,checked_at IS NULL AS pending,
    CASE WHEN checked_at >= now()-interval '90 seconds' AND failures=0 THEN snapshot END AS data
  FROM catalog JOIN pipeline_snapshots USING(project,environment,namespace_uid,dag)
  WHERE issuer=%(issuer)s AND strpos(lower(project||' '||dag),lower(%(q)s))>0
), states AS (
  SELECT *,data IS NOT NULL AND NOT coalesce((data->>'broken')::boolean,false) AS valid,
    data#>>'{runs,0,state}' AS state FROM observations
), grouped AS (
  SELECT project,dag,bool_or(pending) AS pending,
    bool_or(NOT pending AND NOT valid) AS unavailable,
    bool_or(valid AND state='failed') IS TRUE AS failed,
    bool_or(environment='prod' AND valid AND state='failed') AS prod_failed,
    bool_or(valid AND state IN ('running','queued','deferred','up_for_retry')) AS running,
    bool_or(valid AND (data->>'paused')::boolean) AS paused,
    max((data#>>'{runs,0,time}')::timestamptz) FILTER (WHERE valid) AS latest
  FROM states GROUP BY project,dag
), matches AS (
  SELECT *, CASE %(status)s WHEN 'Failed' THEN failed WHEN 'Running' THEN running
    WHEN 'Paused' THEN paused WHEN 'Unavailable' THEN unavailable ELSE true END AS visible
  FROM grouped
), totals AS (
  SELECT count(*) AS all_count,count(*) FILTER (WHERE pending) AS pending,
    count(*) FILTER (WHERE failed) AS failed,count(*) FILTER (WHERE prod_failed) AS prod_failed,
    count(*) FILTER (WHERE running) AS running,count(*) FILTER (WHERE paused) AS paused,
    count(*) FILTER (WHERE unavailable) AS unavailable,count(*) FILTER (WHERE visible) AS total,
    least(%(page)s::bigint,greatest(1,(count(*) FILTER (WHERE visible)+7)/8)) AS page
  FROM matches
), ranked AS (
  SELECT project,dag,row_number() OVER (ORDER BY
    CASE WHEN %(sort)s='' THEN (project || '/' || dag) = ANY(%(pins)s::text[]) END DESC,
    CASE WHEN %(sort)s='failed' THEN failed END DESC,
    CASE WHEN %(sort)s='recent' THEN latest END DESC NULLS LAST,project COLLATE "C",dag COLLATE "C") AS pos
  FROM matches WHERE visible AND NOT %(overview)s
), wanted AS (
  SELECT c.*,r.pos FROM catalog c LEFT JOIN ranked r USING(project,dag) CROSS JOIN totals t
  WHERE (NOT %(overview)s AND r.pos BETWEEN 8*t.page-7 AND 8*t.page)
    OR (c.project=%(source)s AND c.dag=%(dag)s)
)
SELECT t.*,w.project,w.dag,w.environment,w.pos,s.snapshot,s.checked_at,s.failures,
  s.observed_at,s.observed_state,s.checked_at<now()-interval '90 seconds' AS stale
FROM totals t LEFT JOIN wanted w ON true LEFT JOIN pipeline_snapshots s
  ON s.issuer=%(issuer)s AND (s.project,s.environment,s.namespace_uid,s.dag)=
  (w.project,w.environment,w.namespace_uid,w.dag)
ORDER BY w.pos,w.environment
"""


async def page_of(db, keys, q, status, sort, page, overview=False, focus=None, *, pins=()):
    async with db.pool.connection() as conn:
        issuer, projects, envs, uids, dags = await request_snapshots(conn, db, keys)
        source, dag = focus or (None, None)
        cur = await conn.execute(
            DIRECTORY,
            dict(
                issuer=issuer,
                projects=projects,
                envs=envs,
                uids=uids,
                dags=dags,
                q=q.strip(),
                status=status,
                sort=sort,
                pins=list(pins),
                page=min(page, len(keys) + 1),
                overview=overview,
                source=source,
                dag=dag,
            ),
        )
        rows = await cur.fetchall()
    stats = rows[0]
    counts = {k: stats[k.lower()] for k in ("Failed", "Running", "Paused", "Unavailable")}
    counts[""] = stats["all_count"]
    result = dict(counts=counts, pending=stats["pending"], prod_failed=stats["prod_failed"], items=[])
    if overview:
        result["selected"] = [
            dict(project=r["project"], dag=r["dag"], environment=r["environment"])
            for r in rows
            if r["dag"] is not None
        ]
        return result
    end = stats["page"] * 8
    result.update(page=stats["page"], total=stats["total"], selected=[])
    for row in rows:
        if row["dag"] is not None:
            dest = "items" if end - 8 < (row["pos"] or 0) <= end else "selected"
            result[dest].append(
                dict(
                    project=row["project"],
                    environment=row["environment"],
                    dag=row["dag"],
                    health=health(row),
                )
            )
    return result
