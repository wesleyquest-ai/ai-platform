from datetime import datetime
from typing import Literal

from pydantic import BaseModel, HttpUrl

ProjectStatus = Literal["Healthy", "Needs attention", "Provisioning"]
WorkspaceStatus = Literal["Running", "Stopped", "Starting"]
ServiceStatus = Literal["Operational", "Degraded", "Not connected"]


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


class Workspace(BaseModel):
    id: str
    name: str
    project: str
    owner: str
    template: str
    status: WorkspaceStatus


class Workspaces(DemoResponse):
    items: list[Workspace]
