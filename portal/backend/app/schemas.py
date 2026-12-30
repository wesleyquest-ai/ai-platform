from datetime import datetime
from typing import Literal

from pydantic import BaseModel, Field, HttpUrl, computed_field

ProjectStatus = Literal["Healthy", "Needs attention", "Provisioning"]
KubernetesProjectStatus = Literal["Healthy", "Needs attention", "No workloads", "Completed"]
WorkspaceStatus = Literal["Running", "Stopped", "Starting"]
ServiceStatus = Literal["Operational", "Degraded", "Not connected"]
UsageGroupName = Literal["platform", "projects", "system", "other"]


class DemoResponse(BaseModel):
    demo: Literal[True] = True


class Health(BaseModel):
    status: Literal["ok"] = "ok"


class Summary(DemoResponse):
    total_projects: int
    active_workspaces: int
    running_jobs: int
    registered_models: int


class Resource(BaseModel):
    key: Literal["cpu", "memory", "gpu", "storage"]
    used: float
    capacity: float
    unit: Literal["cores", "GiB", "GPUs"]


class TrendPoint(BaseModel):
    label: str
    cpu: int
    memory: int


class Resources(DemoResponse):
    items: list[Resource]
    trend: list[TrendPoint]


class Service(BaseModel):
    name: str
    category: str
    status: ServiceStatus
    url: HttpUrl | None = None


class Services(DemoResponse):
    items: list[Service]


class Activity(BaseModel):
    id: str
    title: str
    project: str
    kind: Literal["Pipeline", "Training", "Deployment", "Workspace"]
    status: Literal["Succeeded", "Running", "Created"]
    occurred_at: datetime


class Activities(DemoResponse):
    items: list[Activity]


class Project(BaseModel):
    id: str
    name: str
    namespace: str
    team: str
    environment: str
    status: ProjectStatus


class Projects(DemoResponse):
    items: list[Project]


class KubernetesProject(BaseModel):
    development_status: str | None = Field(default=None, exclude_if=lambda v: v is None)
    production_status: str | None = Field(default=None, exclude_if=lambda v: v is None)
    lifecycle: str | None = Field(default=None, exclude_if=lambda v: v is None)
    pod_quota: int | None = Field(default=None, exclude_if=lambda v: v is None)
    id: str
    name: str
    namespace: str
    status: KubernetesProjectStatus | Literal["Unavailable"]
    pod_count: int | None


class KubernetesProjects(BaseModel):
    demo: Literal[False] = False
    items: list[KubernetesProject]


class ProjectPage(KubernetesProjects):
    page: int
    total: int
    counts: dict[str, int]


class Quota(BaseModel):
    requested: float
    quota: float
    actual: float
    unit: Literal["cores", "GiB"]


class Workload(BaseModel):
    name: str
    ready: int
    desired: int
    status: Literal["Ready", "Pending"]
    reason: str | None = None


class ProjectDetail(DemoResponse):
    project: Project
    cpu: Quota
    memory: Quota
    workloads: list[Workload]


class Pod(BaseModel):
    node_name: str | None = None
    node_asset_id: str | None = None
    restarts: int = 0
    created_at: datetime | None = None
    name: str
    phase: str
    ready: int
    total: int
    is_ready: bool
    reason: str | None = None


class ResourceQuotaEntry(BaseModel):
    resource: Literal[
        "requests.cpu",
        "requests.memory",
        "limits.cpu",
        "limits.memory",
        "cpu",
        "memory",
        "pods",
        "requests.storage",
        "persistentvolumeclaims",
    ]
    used: str | None = None
    hard: str


class ResourceQuota(BaseModel):
    name: str
    entries: list[ResourceQuotaEntry]


class KubernetesProjectDetail(BaseModel):
    native_workspaces: bool = Field(default=False, exclude_if=lambda v: not v)
    id: str | None = Field(default=None, exclude_if=lambda v: v is None)
    name: str | None = Field(default=None, exclude_if=lambda v: v is None)
    demo: Literal[False] = False
    namespace: str
    status: KubernetesProjectStatus
    pods: list[Pod]
    quotas: list[ResourceQuota]


class UsageReading(BaseModel):
    status: Literal["available", "no_data", "unavailable", "not_configured"]
    value: float | None = None


class ProjectUsage(BaseModel):
    evaluated_at: datetime | None = None
    cpu_cores: UsageReading
    memory_bytes: UsageReading


class ComputeResources(BaseModel):
    gpu: float = Field(default=0, exclude=True)
    cpu_cores: float | None = None
    memory_bytes: float | None = None


class WorkloadAllocation(BaseModel):
    requests: ComputeResources = ComputeResources()
    limits: ComputeResources = ComputeResources()


class InfrastructureNode(WorkloadAllocation):
    asset_id: str | None = None
    hostname: str | None = None
    cluster: str | None = None
    allocatable_pods: int | None = None
    architecture: str | None = Field(default=None, exclude=True)
    blocked: bool = Field(default=False, exclude=True)
    namespace_usage: dict[str, ComputeResources] = Field(default_factory=dict)
    namespace_requests: dict[str, ComputeResources] = Field(default_factory=dict)
    capacity: ComputeResources = ComputeResources()
    usage: ComputeResources = ComputeResources()
    host_usage: ComputeResources = ComputeResources()
    memory_pressure: bool | None = None
    disk_pressure: bool | None = None
    name: str
    ready: bool | None
    cordoned: bool | None = None
    allocatable: ComputeResources


class ServicePod(BaseModel):
    images: list[str] = []
    restarts: int | None = None
    name: str
    phase: str
    ready: bool | None


class ServicePoint(ComputeResources):
    timestamp: int


class ServiceHistory(BaseModel):
    namespaces: dict[str, list[ServicePoint]]


class NamespaceUsage(WorkloadAllocation):
    @computed_field
    @property
    def service_status(self) -> Literal["Unknown", "Idle", "Needs attention", "Ready"] | None:
        if not self.service:
            return None
        if self.pods is None:
            return "Unknown"
        if not self.pods:
            return "Idle"
        if any(p.ready is False or p.phase != "Running" for p in self.pods):
            return "Needs attention"
        return "Ready" if all(p.ready for p in self.pods) else "Unknown"

    active_pods: int | None = None
    service: str | None = None
    pods: list[ServicePod] | None = None
    namespace: str
    usage: ComputeResources


class InfrastructureUsageGroup(BaseModel):
    name: UsageGroupName
    usage: ComputeResources
    namespaces: list[NamespaceUsage]


class InfrastructureTotals(BaseModel):
    status: Literal["live"] = "live"
    evaluated_at: datetime
    capacity: ComputeResources
    allocatable: ComputeResources
    usage: ComputeResources


class InfrastructureSnapshot(InfrastructureTotals, WorkloadAllocation):
    metrics_available: bool = True
    grafana_namespace_dashboard: HttpUrl | None = None
    service_labels_available: bool = False
    namespace_count: int | None = None
    running_pods: int | None = None
    pending_pods: int | None = None
    pending_reasons: dict[str, dict[str, int]] = {}
    nodes: list[InfrastructureNode]
    usage_groups: list[InfrastructureUsageGroup]


class InfrastructureSummary(InfrastructureTotals):
    platform_usage: ComputeResources


class InfrastructureDisabled(BaseModel):
    status: Literal["disabled"] = "disabled"


class Workspace(BaseModel):
    id: str
    name: str
    project: str
    owner: str
    template: str
    status: WorkspaceStatus


class Workspaces(DemoResponse):
    items: list[Workspace]


class MembershipUsage(BaseModel):
    project_count: int
    usage: ComputeResources
    limits: ComputeResources


class ProjectResources(BaseModel):
    usage: ComputeResources
    limits: ComputeResources


class OverviewUsage(InfrastructureTotals):
    projects: dict[str, ProjectResources]
    membership: MembershipUsage | None
