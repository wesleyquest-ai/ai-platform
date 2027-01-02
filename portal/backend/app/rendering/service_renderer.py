"""Shared registration contract. Keep in sync with GitOps via sync_renderer.py."""

import re

ID = re.compile(r"project-[a-z0-9](?:[a-z0-9-]{0,40}[a-z0-9])?")


def registration(key, services, repo, environment="development"):
    env = {"development": "dev", "production": "prod"}[environment]
    ns = f"{key}-{env}"
    scope = ns + "-apps"
    destination = {"namespace": ns, "server": "https://kubernetes.default.svc"}
    if not ID.fullmatch(key) or not services or len(set(services)) != len(services):
        raise ValueError("Expected one project and distinct services")
    docs = [
        {
            "apiVersion": "argoproj.io/v1alpha1",
            "kind": "AppProject",
            "metadata": {
                "name": scope,
                "namespace": "argocd",
                "finalizers": ["resources-finalizer.argocd.argoproj.io"],
            },
            "spec": {
                "sourceRepos": [repo],
                "destinations": [destination],
                "clusterResourceWhitelist": [],
                "namespaceResourceWhitelist": [
                    {"group": "apps", "kind": "Deployment"},
                    {"group": "", "kind": "Service"},
                ],
            },
        }
    ]
    if env == "prod":
        docs = []  # Project policies already own the production AppProject.
    for service in sorted(services):
        name = f"{key}-{service}-{env}"
        if len(name) > 63 or not re.fullmatch(r"[a-z](?:[a-z0-9-]*[a-z0-9])?", service):
            raise ValueError("Invalid service name or Application longer than 63 characters")
        docs.append(
            {
                "apiVersion": "argoproj.io/v1alpha1",
                "kind": "Application",
                "metadata": {
                    "name": name,
                    "namespace": "argocd",
                    "labels": {
                        "app.kubernetes.io/name": service,
                        "platform.ai-platform.io/project": key,
                        "platform.ai-platform.io/environment": env,
                    },
                    "finalizers": ["resources-finalizer.argocd.argoproj.io"],
                },
                "spec": {
                    "project": scope,
                    "source": {
                        "repoURL": repo,
                        "targetRevision": "main",
                        "path": f"apps/{key}/{service}/overlays/{environment}",
                    },
                    "destination": destination,
                    "syncPolicy": {
                        "automated": {"prune": True, "selfHeal": True},
                        "syncOptions": ["FailOnSharedResource=true"],
                    },
                },
            }
        )
        if env == "prod":
            del docs[-1]["spec"]["syncPolicy"]["automated"]
    return docs
