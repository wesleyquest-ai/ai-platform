from decimal import ROUND_CEILING, Decimal

import yaml
from fastapi import HTTPException
from kubernetes.utils.quantity import parse_quantity

from . import catalog

FIELDS = {
    "requests.cpu": ("cpuRequestMillis", Decimal(1000)),
    "limits.cpu": ("cpuLimitMillis", Decimal(1000)),
    "requests.memory": ("memoryRequestMiB", Decimal(1) / 2**20),
    "limits.memory": ("memoryLimitMiB", Decimal(1) / 2**20),
    "pods": ("pods", Decimal(1)),
}


def minimums(values: dict, keys) -> dict[str, int]:
    result = {}
    for key in keys:
        field, scale = FIELDS[key]
        raw = values[key]
        if raw is None:
            raise ValueError("Missing resource")
        value = parse_quantity(str(raw)) * scale
        if not value.is_finite() or value < 0:
            raise ValueError("Invalid resource")
        result[field] = int(value.to_integral_value(rounding=ROUND_CEILING))
    return result


def check_minimum(quota: catalog.Development, minimum: dict[str, int], reason: str):
    below = [key for key, (field, _) in FIELDS.items() if getattr(quota, field) < minimum.get(field, 0)]
    if below:
        raise HTTPException(422, f"Quota below {reason} for {', '.join(below)}.")


def container_defaults(source: str | None) -> dict[str, int]:
    try:
        policy = yaml.safe_load(source or "")
        if policy["kind"] != "LimitRange":
            raise ValueError
        (rule,) = [r for r in policy["spec"]["limits"] if r["type"] == "Container"]
        values = {
            f"{prefix}.{resource}": rule[section][resource]
            for prefix, section in (("requests", "defaultRequest"), ("limits", "default"))
            for resource in ("cpu", "memory")
        }
        return minimums(values, values)
    except (KeyError, ValueError, TypeError, ArithmeticError, yaml.YAMLError) as exc:
        raise HTTPException(503, "Cannot verify GitOps container defaults.") from exc
