"""Budget for active namespace request quotas, in whole mCPU and MiB."""

from math import floor
from pathlib import Path

from fastapi import HTTPException
from pydantic import BaseModel, ConfigDict, Field

from ..catalog import Definition
from ..core.schemas import InfrastructureDisabled, InfrastructureSnapshot


class Reserve(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    cpuMillis: int = Field(ge=0, le=2147483647)
    memoryMiB: int = Field(ge=0, le=2147483647)


class ReserveChange(BaseModel):
    model_config = ConfigDict(extra="forbid")
    previous: Reserve
    reserved: Reserve


def read(path: Path) -> Reserve:
    try:
        return Reserve.model_validate_json(path.with_name("pool.json").read_bytes())
    except (OSError, ValueError) as exc:
        raise HTTPException(503, "Project pool configuration unavailable. Check portal-projects.") from exc


def totals(project):
    return {
        field: getattr(project.development, field)
        + (getattr(project.production, field) if project.production else 0)
        for field in type(project.development).model_fields
    }


def validate(
    snapshot: InfrastructureSnapshot | InfrastructureDisabled,
    projects: dict[str, Definition],
    reserved: Reserve,
    replacement: Definition | None = None,
    *,
    previous_reserve: Reserve | None = None,
):
    if isinstance(snapshot, InfrastructureDisabled) or not snapshot.nodes:
        raise HTTPException(503, "Cannot verify cluster allocatable resources.")
    cpu = memory = 0
    for node in snapshot.nodes:
        if node.ready is False or node.cordoned is True:
            continue
        resources = node.allocatable
        if node.ready is None or node.cordoned is None:
            raise HTTPException(503, "Missing node readiness or scheduling status.")
        if resources.cpu_cores is None or resources.memory_bytes is None:
            raise HTTPException(503, "Node allocatable data is incomplete. Retry later.")
        cpu += resources.cpu_cores
        memory += resources.memory_bytes
    # A degraded cluster must still permit gradual reductions, even above budget.
    if (
        previous_reserve
        and reserved.cpuMillis <= previous_reserve.cpuMillis
        and reserved.memoryMiB <= previous_reserve.memoryMiB
    ):
        return
    if replacement and replacement.id in projects:
        old = totals(projects[replacement.id])
        if all(value <= old[key] for key, value in totals(replacement).items()):
            return
    # Sum integer budgets, excluding the edited project exactly once.
    cpu_left = floor(round(cpu * 1000, 7)) - reserved.cpuMillis
    memory_left = floor(memory / 2**20) - reserved.memoryMiB
    for project in projects.values():
        if replacement and project.id == replacement.id:
            continue
        assigned = totals(project)
        cpu_left -= assigned["cpuRequestMillis"]
        memory_left -= assigned["memoryRequestMiB"]
    exceeded = []
    if (totals(replacement)["cpuRequestMillis"] if replacement else 0) > cpu_left:
        exceeded.append("CPU")
    if (totals(replacement)["memoryRequestMiB"] if replacement else 0) > memory_left:
        exceeded.append("memory")
    if exceeded:
        raise HTTPException(
            422,
            f"Insufficient {' and '.join(exceeded)} in the project pool. "
            "Requests plus platform reserves must fit allocatable capacity on Ready, uncordoned nodes. "
            "Reduce quotas without increasing other fields.",
        )
