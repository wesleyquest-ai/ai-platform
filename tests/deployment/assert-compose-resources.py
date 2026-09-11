#!/usr/bin/env python3
import json
import sys


EXPECTED_SERVICES = {
    "gateway",
    "postgres",
    "minio",
    "minio-init",
    "prefect-server",
    "prefect-worker",
    "mlflow",
    "api",
    "web",
}


config = json.load(sys.stdin)
services = config["services"]
if set(services) != EXPECTED_SERVICES:
    raise SystemExit(f"unexpected Compose services: {sorted(services)}")

for name, service in services.items():
    resources = service.get("deploy", {}).get("resources", {})
    limits = resources.get("limits", {})
    reservations = resources.get("reservations", {})
    for field in ("cpus", "memory"):
        if not limits.get(field):
            raise SystemExit(f"{name} is missing resource limit: {field}")
        if not reservations.get(field):
            raise SystemExit(f"{name} is missing resource reservation: {field}")

published_services = {name for name, service in services.items() if service.get("ports")}
if published_services != {"gateway"}:
    raise SystemExit(f"only gateway may publish host ports: {sorted(published_services)}")

gateway_ports = services["gateway"]["ports"]
if len(gateway_ports) != 1 or gateway_ports[0]["published"] != "28080":
    raise SystemExit(f"unexpected gateway ports: {gateway_ports}")

print(f"Compose resource validation passed for {len(services)} services.")
