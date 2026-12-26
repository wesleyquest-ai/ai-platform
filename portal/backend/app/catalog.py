import logging
from pathlib import Path
from typing import Annotated, Literal

from fastapi import HTTPException
from pydantic import BaseModel, ConfigDict, Field, TypeAdapter, field_validator, model_validator

ProjectId = Annotated[str, Field(strict=True, pattern=r"^project-[a-z0-9](?:[a-z0-9-]{0,40}[a-z0-9])?$")]
Quantity = Annotated[int, Field(gt=0, le=2147483647)]


class Development(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    cpuRequestMillis: Quantity
    cpuLimitMillis: Quantity
    memoryRequestMiB: Quantity
    memoryLimitMiB: Quantity
    pods: Quantity

    @model_validator(mode="after")
    def check_limits(self):
        if self.cpuRequestMillis > self.cpuLimitMillis or self.memoryRequestMiB > self.memoryLimitMiB:
            raise ValueError("Requests cannot exceed limits.")
        return self


class StorageQuota(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    requestsGi: Quantity
    claims: Quantity


DEFAULT_STORAGE = StorageQuota(claims=10, requestsGi=100)


class Production(Development):
    storageQuota: StorageQuota


class Definition(BaseModel):
    production: Production | None = Field(default=None, exclude_if=lambda v: v is None)
    storageQuota: StorageQuota | None = Field(default=None, exclude_if=lambda v: v is None)
    model_config = ConfigDict(extra="forbid", strict=True)
    id: ProjectId
    name: str = Field(min_length=1, max_length=80)
    development: Development
    description: str = Field(default="", max_length=300, exclude_if=lambda v: not v)

    @field_validator("storageQuota", "production", mode="before")
    @classmethod
    def require_storage_object(cls, value):
        if value is None:
            raise ValueError("Omit optional resource objects when unset.")
        return value

    @field_validator("description")
    @classmethod
    def check_description(cls, value: str):
        if not value.isprintable() or value != value.strip():
            raise ValueError("Use a single line without leading or trailing spaces.")
        return value

    @field_validator("name")
    @classmethod
    def check_name(cls, value: str) -> str:
        if not value.strip() or not value.isprintable():
            raise ValueError("Invalid display name.")
        return value


class Change(BaseModel):
    model_config = ConfigDict(extra="forbid")
    action: Literal["create", "update", "purge"]
    id: ProjectId
    confirmation: str | None = None
    previous: Definition | None = None
    project: Definition | None = None

    @property
    def changes_capacity(self):
        return self.project and (
            not self.previous
            or self.previous.development != self.project.development
            or self.previous.production != self.project.production
        )

    def validate_against(self, projects: dict[str, Definition]):
        current = projects.get(self.id)
        if current != self.previous or ((current is None) != (self.action == "create")):
            raise HTTPException(409, "The project changed or already exists. Refresh and try again.")
        if (
            current
            and current.production
            and (not self.project or not self.project.production or self.action == "purge")
        ):
            raise HTTPException(
                409, "Decommission production before deleting the project or removing the environment."
            )
        if self.project and self.project.production:
            claims = (
                current.production.storageQuota.claims
                if current and current.production
                else DEFAULT_STORAGE.claims
            )
            if self.project.production.storageQuota.claims != claims:
                raise HTTPException(422, "Manage custom production PVC counts through GitOps.")
        if self.action == "purge":
            if self.confirmation != self.id:
                raise HTTPException(422, "Type the exact project ID to confirm deletion.")
            if self.project is not None:
                raise HTTPException(422, "Deletion cannot change a definition.")
        elif not self.project or self.project.id != self.id or self.project == current:
            raise HTTPException(422, "Provide a changed definition with the same project ID.")
        else:
            previous = current.storageQuota if current else None
            target = self.project.storageQuota
            if previous and not target:
                raise HTTPException(422, "Remove storage quotas through GitOps.")
            if target and target.claims != (previous.claims if previous else DEFAULT_STORAGE.claims):
                raise HTTPException(422, "Manage custom PVC counts through GitOps.")


adapter = TypeAdapter(dict[ProjectId, Definition])


def deleted(path: Path) -> list[str]:
    try:
        return TypeAdapter(list[ProjectId]).validate_json(path.with_name("deleted.json").read_bytes())
    except FileNotFoundError:
        return []
    except (OSError, ValueError) as exc:
        raise HTTPException(503, "Project ID index unavailable.") from exc


def read(path: Path) -> dict[str, Definition]:
    # Reopen on each request so kubelet's atomic symlink replacement is visible.
    try:
        projects = adapter.validate_json(path.read_bytes())
        if any(key != project.id for key, project in projects.items()):
            raise ValueError("Project ID mismatch")
        return projects
    except (OSError, ValueError) as exc:
        logging.getLogger(__name__).warning("Project catalog unavailable (%s)", type(exc).__name__)
        raise HTTPException(503, "Project catalog is temporarily unavailable.") from exc
