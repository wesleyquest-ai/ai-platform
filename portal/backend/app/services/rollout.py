"""Production rollout headroom, including the temporary replica."""

from math import ceil
from types import SimpleNamespace

import yaml
from fastapi import HTTPException
from kubernetes import client
from kubernetes.utils.quantity import parse_quantity

from ..integrations.kubernetes import _core_api, _pages


def current_quota(api, ns):
    return next(
        (
            q.status
            for q in _pages(api.list_namespaced_resource_quota, ns)
            if q.metadata.name == "project-capacity"
        ),
        None,
    )


def require_room(quota, extra):
    for key, value in extra.items():
        if not quota or key not in (quota.hard or {}) or key not in (quota.used or {}):
            raise HTTPException(409, "Wait for project quota status.")
        free = parse_quantity(quota.hard[key]) - parse_quantity(quota.used[key])
        if free < value:
            raise HTTPException(409, f"Insufficient quota for {key}. Check rollout headroom.")


def allocation(spec):
    unit = {"pods": parse_quantity("1")}
    for group in ("requests", "limits"):
        unit[group + ".cpu"] = parse_quantity(f"{spec.cpu}m")
        unit[group + ".memory"] = parse_quantity(f"{spec.memory}Mi")
    return unit


def capacity(quota, spec, previous=None, *, surge=False):
    unit = allocation(spec)
    old = allocation(previous) if previous else {}
    # During a resize the largest mix may occur at the beginning or the end.
    extra = {}
    for key, value in unit.items():
        delta = value * spec.replicas - (old[key] * previous.replicas if previous else 0)
        extra[key] = max(0, delta) + (max(value, old.get(key, 0)) if surge else 0)
    require_room(quota, extra)


def production_capacity(settings, ns, name, initial=None):
    with _core_api(settings.kubernetes_mode, settings.kubeconfig) as api:
        quota = current_quota(api, ns)
        apps = client.AppsV1Api(api.api_client)
        dep = next(
            (d for d in _pages(apps.list_namespaced_deployment, ns) if d.metadata.name == name), None
        )
        if not dep:
            if initial:
                capacity(quota, initial, surge=True)
                return
            raise HTTPException(409, "Production deployment missing. Check its initial rollout.")
        spec = dep.spec
        strategy = spec.strategy.rolling_update if spec.strategy else None
        if not strategy or not spec.replicas:
            raise HTTPException(409, "Review the production rolling update strategy.")

        def count(value, up):
            if value is None:
                value = "25%"
            if str(value).endswith("%"):
                number = spec.replicas * int(value[:-1]) / 100
                return ceil(number) if up else int(number)
            return int(value)

        surge = count(strategy.max_surge, True)
        if surge < 1 or count(strategy.max_unavailable, False):
            raise HTTPException(
                409, "Production requires zero unavailable pods and surge capacity. Review Settings."
            )
        pod = spec.template.spec
        extra = {"pods": surge}
        for group in ("requests", "limits"):
            for resource in ("cpu", "memory"):

                def amount(container, group=group, resource=resource):
                    values = getattr(container.resources, group, None) or {}
                    if resource not in values:
                        raise HTTPException(409, "Review production pod resource requests and limits.")
                    return parse_quantity(values[resource])

                total = sum(amount(c) for c in pod.containers)
                peak = max([total] + [amount(c) for c in pod.init_containers or []])
                extra[group + "." + resource] = surge * (
                    peak + parse_quantity((pod.overhead or {}).get(resource, "0"))
                )
        require_room(quota, extra)


def desired_resources(text):
    """Parse the managed overlay for the first deployment or an interrupted sync."""
    try:
        doc = yaml.safe_load(text)
        patch = yaml.safe_load(doc["patches"][0]["patch"])
        values = patch["spec"]["template"]["spec"]["containers"][0]["resources"]["requests"]
        return SimpleNamespace(
            cpu=int(values["cpu"].removesuffix("m")),
            memory=int(values["memory"].removesuffix("Mi")),
            replicas=int(doc["replicas"][0]["count"]),
        )
    except (KeyError, IndexError, AttributeError, TypeError, ValueError, yaml.YAMLError):
        return None
