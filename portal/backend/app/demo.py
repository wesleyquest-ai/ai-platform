from .core.schemas import (
    Activity,
    Project,
    ProjectDetail,
    Quota,
    Resource,
    Service,
    TrendPoint,
    Workload,
    Workspace,
)

PROJECTS = [
    Project(
        id="project-a",
        name="project-a",
        namespace="project-a",
        team="Data Engineering",
        environment="Development",
        status="Healthy",
    ),
    Project(
        id="project-b",
        name="project-b",
        namespace="project-b",
        team="Applied AI",
        environment="Development",
        status="Needs attention",
    ),
    Project(
        id="model-evaluation",
        name="model-evaluation",
        namespace="model-evaluation",
        team="Applied AI",
        environment="Development",
        status="Provisioning",
    ),
]

PROJECT_DETAILS = {
    "project-a": ProjectDetail(
        project=PROJECTS[0],
        cpu=Quota(requested=2, quota=8, actual=1.4, unit="cores"),
        memory=Quota(requested=6, quota=16, actual=4.8, unit="GiB"),
        workloads=[
            Workload(name="pipeline-api", ready=2, desired=2, status="Ready"),
            Workload(name="feature-worker", ready=1, desired=1, status="Ready"),
        ],
    ),
    "project-b": ProjectDetail(
        project=PROJECTS[1],
        cpu=Quota(requested=6, quota=8, actual=3.2, unit="cores"),
        memory=Quota(requested=12, quota=16, actual=10.3, unit="GiB"),
        workloads=[
            Workload(name="inference-api", ready=1, desired=1, status="Ready"),
            Workload(
                name="training-worker",
                ready=0,
                desired=1,
                status="Pending",
                reason="Waiting for available GPU capacity",
            ),
        ],
    ),
    "model-evaluation": ProjectDetail(
        project=PROJECTS[2],
        cpu=Quota(requested=0, quota=4, actual=0, unit="cores"),
        memory=Quota(requested=0, quota=8, actual=0, unit="GiB"),
        workloads=[],
    ),
}

WORKSPACES = [
    Workspace(
        id="etl-notebook",
        name="etl-notebook",
        project="project-a",
        owner="Alex Morgan",
        template="Python CPU",
        status="Running",
    ),
    Workspace(
        id="training-lab",
        name="training-lab",
        project="project-b",
        owner="Jordan Lee",
        template="Python GPU",
        status="Running",
    ),
    Workspace(
        id="feature-sandbox",
        name="feature-sandbox",
        project="project-a",
        owner="Alex Morgan",
        template="JupyterLab",
        status="Stopped",
    ),
    Workspace(
        id="model-eval",
        name="model-eval",
        project="model-evaluation",
        owner="Sam Patel",
        template="Python CPU",
        status="Starting",
    ),
]

RESOURCES = [
    Resource(key="cpu", used=20.5, capacity=48, unit="cores"),
    Resource(key="memory", used=68.3, capacity=128, unit="GiB"),
    Resource(key="gpu", used=3, capacity=8, unit="GPUs"),
    Resource(key="storage", used=312, capacity=1024, unit="GiB"),
]

TREND = [
    TrendPoint(label=label, cpu=cpu, memory=memory)
    for label, cpu, memory in [
        ("00:00", 17, 34),
        ("02:00", 23, 38),
        ("04:00", 20, 36),
        ("06:00", 29, 41),
        ("08:00", 34, 45),
        ("10:00", 28, 43),
        ("12:00", 44, 48),
        ("14:00", 36, 50),
        ("16:00", 49, 55),
        ("18:00", 38, 50),
        ("20:00", 46, 54),
        ("22:00", 43, 53),
    ]
]

SERVICES = {
    "prefect": Service(name="Prefect", category="Workflow orchestration", status="Operational"),
    "openmetadata": Service(name="OpenMetadata", category="Data catalog", status="Not connected"),
    "mlflow": Service(name="MLflow", category="Experiment tracking", status="Operational"),
    "argocd": Service(name="Argo CD", category="GitOps delivery", status="Operational"),
    "registry": Service(name="Container Registry", category="Image storage", status="Not connected"),
    "postgresql": Service(name="PostgreSQL", category="Relational database", status="Operational"),
    "minio": Service(name="MinIO", category="Object storage", status="Not connected"),
}

ACTIVITIES = [
    Activity(
        id="pipeline-run",
        title="Daily ingestion completed",
        project="project-a",
        kind="Pipeline",
        status="Succeeded",
        occurred_at="2026-12-08T16:42:00Z",
    ),
    Activity(
        id="training-run",
        title="Model training started",
        project="project-b",
        kind="Training",
        status="Running",
        occurred_at="2026-12-08T16:10:00Z",
    ),
    Activity(
        id="model-rollout",
        title="Inference service updated",
        project="project-b",
        kind="Deployment",
        status="Succeeded",
        occurred_at="2026-12-08T14:25:00Z",
    ),
    Activity(
        id="workspace-created",
        title="Notebook workspace created",
        project="project-a",
        kind="Workspace",
        status="Created",
        occurred_at="2026-12-08T13:12:00Z",
    ),
]
