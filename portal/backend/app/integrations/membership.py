"""Keycloak direct membership only, scoped to a project group."""

import logging
from typing import Literal
from urllib.parse import quote

import httpx
from fastapi import HTTPException
from pydantic import BaseModel, ConfigDict, Field, SecretStr

logger = logging.getLogger(__name__)


class Member(BaseModel):
    id: str = Field(pattern=r"^[a-zA-Z0-9:_@.-]+$", min_length=1)
    username: str


class Edit(BaseModel):
    model_config = ConfigDict(extra="forbid")
    action: Literal["add", "remove"]
    username: str = Field(min_length=1, max_length=255)
    member_id: str | None = None


def segment(value: str) -> str:
    if not isinstance(value, str) or value in ("", ".", "..") or "/" in value:
        raise ValueError("Invalid Keycloak identifier")
    return quote(value, safe="")


async def access(
    issuer: str,
    admin_url: str,
    secret: SecretStr,
    project: str,
    edit: Edit | None = None,
    *,
    first: int = 0,
    ensure_group: bool = False,
) -> list[Member]:
    base = admin_url.rstrip("/") + "/admin/realms/" + segment(issuer.rstrip("/").split("/")[-1]) + "/"
    try:
        async with httpx.AsyncClient(base_url=base, timeout=8) as client:
            response = await client.post(
                issuer.rstrip("/") + "/protocol/openid-connect/token",
                data={
                    "grant_type": "client_credentials",
                    "client_id": "portal-members",
                    "client_secret": secret.get_secret_value(),
                },
            )
            token = response.raise_for_status().json()["access_token"]
            client.headers["Authorization"] = f"Bearer {token}"
            path = "/projects/" + segment(project)
            response = await client.get("group-by-path" + path)
            if response.status_code == 404 and ensure_group:
                parent = (await client.get("group-by-path/projects")).raise_for_status().json()
                if parent["path"] != "/projects":
                    raise ValueError("Unexpected parent group")
                created = await client.post(
                    f"groups/{segment(parent['id'])}/children", json={"name": project}
                )
                if created.status_code != 409:
                    created.raise_for_status()
                response = await client.get("group-by-path" + path)
            if response.status_code == 404:
                raise HTTPException(409, "The Keycloak project group is not ready.")
            group = response.raise_for_status().json()
            if group["path"] != path:
                raise ValueError("Unexpected group")
            group_id = segment(group["id"])
            if ensure_group:
                return []
            if edit is None:
                result = await client.get(
                    f"groups/{group_id}/members",
                    params={"first": first, "max": 51, "briefRepresentation": "true"},
                )
                return [Member.model_validate(row) for row in result.raise_for_status().json()]
            result = await client.get(
                "users", params={"username": edit.username, "exact": "true", "max": 2}
            )
            users = result.raise_for_status().json()
            if len(users) != 1 or users[0]["username"] != edit.username:
                raise HTTPException(404, "Enter an exact Keycloak username.")
            member = Member.model_validate(users[0])
            if edit.action == "remove" and member.id != edit.member_id:
                raise HTTPException(409, "Membership changed. Refresh and try again.")
            method = "PUT" if edit.action == "add" else "DELETE"
            result = await client.request(method, f"users/{segment(member.id)}/groups/{group_id}")
            result.raise_for_status()
            return [member]
    except (httpx.HTTPError, KeyError, ValueError, TypeError) as exc:
        logger.warning("Keycloak membership request failed (%s)", type(exc).__name__)
        raise HTTPException(
            503, "Cannot access Keycloak membership. Check connectivity and permissions."
        ) from exc
