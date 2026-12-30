"""GitOps paths shared by Portal, image promotion and project rendering."""

import os
import re

CLUSTER_ID = os.environ.get("PLATFORM_CLUSTER_ID", "main")
if not re.fullmatch(r"[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?", CLUSTER_ID):
    raise ValueError("Invalid PLATFORM_CLUSTER_ID")

CLUSTER_DIR = f"clusters/{CLUSTER_ID}"
PORTAL_OVERLAY = f"apps/portal/overlays/{CLUSTER_ID}"
POLICIES_DIR = f"{CLUSTER_DIR}/project-policies"
SERVICES_DIR = f"{CLUSTER_DIR}/services/managed"
PORTAL_MANIFEST = f"{PORTAL_OVERLAY}/kustomization.yaml"
