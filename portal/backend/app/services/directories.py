"""Page authorized catalog rows, keeping both environments for service actions."""

from datetime import datetime
from itertools import groupby


def project_page(result, page, size, q, status, sort, desc):
    counts = {}
    visible = []
    needle = q.strip().casefold()
    for item in result.items:
        counts[item.status] = counts.get(item.status, 0) + 1
        if status == "attention":
            if item.status not in ("Needs attention", "Unavailable", "Provisioning"):
                continue
        elif status and item.status != status:
            continue
        if any(
            needle in field.casefold() for field in (item.name + " " + item.id, item.status, item.namespace)
        ):
            visible.append(item)
    if sort:
        visible.sort(key=lambda r: (getattr(r, sort).casefold(), r.id), reverse=desc)
    page = max(1, min(page, (len(visible) + size - 1) // size))
    return dict(
        demo=False,
        items=visible[(page - 1) * size : page * size],
        page=page,
        total=len(visible),
        counts=counts,
    )


def state(row):
    if (
        row.get("stage") == "stalled"
        or (row["sync"] != "Synced" and row.get("operation") != "Running")
        or row.get("operation") in ("Failed", "Error")
        or row["health"] not in ("Healthy", "Progressing")
        or (
            not row.get("stage")
            and row["health"] == "Healthy"
            and row.get("desired") is not None
            and row.get("ready") is not None
            and row["ready"] < row["desired"]
        )
    ):
        return "attention"
    if (
        row.get("operation") == "Running"
        or row["health"] == "Progressing"
        or row.get("stage") in ("observing", "updating", "replacing", "starting")
    ):
        return "Progressing"
    return "Healthy"


def deployment_page(rows, page, env, q, status, sort, pins, release, scope):
    counts = {"": 0, "Healthy": 0, "Progressing": 0, "attention": 0}
    projects = sorted({r["project"] for r in rows})
    needle = q.strip().casefold()
    pinned = set(pins)
    groups = []
    selected = counterpart = None

    def key(row):
        return row["project"] + "/" + row["service"]

    for name, entries in groupby(sorted(rows, key=key), key):
        group = list(entries)
        visible = []
        for row in group:
            if row["application"] == release:
                selected = row
                counterpart = next((r for r in group if r["environment"] != row["environment"]), None)
            if (scope and row["project"] != scope) or (env and row["environment"] != env):
                continue
            history = row.get("history", [])
            fields = [
                row["project"],
                row["service"],
                row["environment"],
                *row["images"],
                *(h.get("revision") or "" for h in history),
            ]
            if needle not in " ".join(fields).casefold():
                continue
            label = state(row)
            counts[""] += 1
            counts[label] += 1
            if not status or label == status:
                visible.append(row)
        if not visible:
            continue
        rank = 0
        if sort == "recent":
            rank = -max(
                (
                    datetime.fromisoformat(r["history"][0]["deployed"]).timestamp()
                    for r in visible
                    if r.get("history") and r["history"][0].get("deployed")
                ),
                default=0,
            )
        elif not sort:
            rank = min(("attention", "Progressing", "Healthy").index(state(r)) for r in group)
        groups.append(((name not in pinned, rank, name), group, visible))
    groups.sort(key=lambda g: g[0])
    page = max(1, min(page, (len(groups) + 7) // 8))
    chunk = groups[8 * (page - 1) : 8 * page]
    return dict(
        items=[r for _, group, _ in chunk for r in group],
        visible=[r["application"] for _, _, matches in chunk for r in matches],
        projects=projects,
        counts=counts,
        total=len(groups),
        page=page,
        selected=selected,
        counterpart=counterpart,
    )
