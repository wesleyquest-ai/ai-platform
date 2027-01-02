from typing import Annotated

from fastapi import Depends, HTTPException

from .. import catalog
from ..core.auth import Authentication, Principal
from ..core.config import Settings


class Context:
    def __init__(self, settings: Settings, auth: Authentication):
        self.settings = settings
        self.auth = auth
        self.viewer = Annotated[Principal | None, Depends(auth.require_user)]
        self.project_ids_dependency = Annotated[set[str], Depends(self.project_ids)]

    def definitions(self) -> dict[str, catalog.Definition]:
        path = self.settings.projects_file
        return catalog.read(path) if path else {}

    def project_ids(self) -> set[str]:
        return (
            set(self.definitions()) if self.settings.projects_file else self.settings.kubernetes_namespaces
        )

    def require_operator(self, user: Principal | None):
        if not user or not user.admin:
            raise HTTPException(403, "Administrator access is required.")
        if not self.settings.projects_file or self.settings.kubernetes_mode == "demo":
            raise HTTPException(404, "Project management is disabled.")
