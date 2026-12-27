# /// script
# requires-python = ">=3.12,<3.13"
# dependencies = [
#   "apache-airflow==3.2.2",
#   "apache-airflow-providers-cncf-kubernetes==12.1.0",
#   "kubernetes-validate==1.37.0",
#   "pyyaml>=6,<7",
# ]
# ///
"""Render only. No Kubernetes connection, credentials or workload submission."""

import argparse
import hashlib
import os
import subprocess
import tempfile
from pathlib import Path

import yaml

CHART_SHA = "1f7d1dfe3d58e2c54899950aba907a43625a18c8b6fb3c54760c21592129a5b6"


def render(chart, namespace):
    values = {
        "executor": "LocalExecutor",
        "redis": {"enabled": False},
        "statsd": {"enabled": False},
        "triggerer": {"enabled": True, "persistence": {"enabled": False}},
        "postgresql": {"enabled": False},
        "data": {"metadataSecretName": "airflow-metadata"},
        "createUserJob": {"enabled": False},
        "multiNamespaceMode": False,
        "allowPodLaunching": False,
        "allowJobLaunching": False,
        "webserver": {"allowPodLogReading": False},
        "apiServer": {"allowPodLogReading": False},
    }
    result = subprocess.check_output(
        [
            "helm",
            "template",
            "airflow",
            str(chart),
            "--namespace",
            namespace,
            "-f",
            "-",
        ],
        input=yaml.safe_dump(values),
        text=True,
    )
    assert "executor = LocalExecutor" in result
    workloads = set()
    for obj in yaml.safe_load_all(result):
        if not obj:
            continue
        kind = obj["kind"]
        assert kind not in {"ClusterRole", "ClusterRoleBinding", "Role", "RoleBinding"}
        assert obj["metadata"].get("namespace", namespace) == namespace
        if kind in ("Deployment", "StatefulSet", "DaemonSet"):
            workloads.add(obj["metadata"]["name"])
    assert workloads == {
        "airflow-" + part
        for part in ("api-server", "dag-processor", "scheduler", "triggerer")
    }
    print("PASS", namespace, "four persistent workloads, no chart RBAC")


def task_pod(environment):
    from airflow.providers.cncf.kubernetes.operators.pod import KubernetesPodOperator
    from airflow.sdk import DAG
    from kubernetes.client import ApiClient, V1ResourceRequirements
    from kubernetes_validate import validate

    namespace = "project-check-" + environment
    size = {"cpu": "100m", "memory": "128Mi"}
    with DAG("project-check-smoke", schedule=None, catchup=False, max_active_runs=1):
        task = KubernetesPodOperator(
            task_id="smoke",
            namespace=namespace,
            in_cluster=True,
            image="registry.invalid/smoke@sha256:" + "a" * 64,
            cmds=["python", "-c", "print('ok')"],
            service_account_name="pipeline-task",
            automount_service_account_token=False,
            security_context={
                "runAsNonRoot": True,
                "runAsUser": 1000,
                "seccompProfile": {"type": "RuntimeDefault"},
            },
            container_security_context={
                "allowPrivilegeEscalation": False,
                "capabilities": {"drop": ["ALL"]},
            },
            container_resources=V1ResourceRequirements(requests=size, limits=size),
            deferrable=True,
            do_xcom_push=False,
            on_finish_action="delete_pod",
            get_logs=True,
            active_deadline_seconds=300,
        )
    pod = ApiClient().sanitize_for_serialization(
        task.build_pod_request_obj(dry_run=True)
    )
    validate(pod, desired_version="1.37.0", strict=True)
    spec = pod["spec"]
    assert pod["metadata"]["namespace"] == namespace
    assert (
        spec["serviceAccountName"] == "pipeline-task"
        and spec["automountServiceAccountToken"] is False
    )
    assert not spec.get("volumes") and not spec.get("hostNetwork")
    (container,) = spec["containers"]
    assert container["resources"] == {"limits": size, "requests": size}
    assert not container.get("envFrom") and not container.get("volumeMounts")
    assert container["securityContext"]["allowPrivilegeEscalation"] is False
    print("PASS", namespace, "KPO Pod schema and task settings")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("chart", type=Path, help="official airflow-1.22.0.tgz")
    args = parser.parse_args()
    if (
        not __debug__
        or hashlib.sha256(args.chart.read_bytes()).hexdigest() != CHART_SHA
    ):
        parser.error("Enable assertions and use the pinned chart archive.")
    with tempfile.TemporaryDirectory() as directory:
        os.environ["AIRFLOW_HOME"] = directory
        os.environ["KUBECONFIG"] = str(Path(directory) / "unused")
        for env in ("dev", "prod"):
            render(args.chart, "airflow-" + env)
            task_pod(env)


if __name__ == "__main__":
    main()
