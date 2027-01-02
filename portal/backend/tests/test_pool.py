from types import SimpleNamespace

import pytest
from fastapi import HTTPException

from app.catalog import Definition
from app.core.schemas import ComputeResources, InfrastructureNode
from app.services.resource_pool import Reserve, validate


def node(name, cpu, memory, ready=True, cordoned=False):
    return InfrastructureNode(
        name=name,
        ready=ready,
        cordoned=cordoned,
        allocatable=ComputeResources(cpu_cores=cpu, memory_bytes=memory * 2**20),
    )


def project(cpu, memory, pods=10):
    return Definition(
        id="project-a",
        name="A",
        development=dict(
            cpuRequestMillis=cpu,
            memoryRequestMiB=memory,
            cpuLimitMillis=8000,
            memoryLimitMiB=8192,
            pods=pods,
        ),
    )


zero = Reserve(cpuMillis=0, memoryMiB=0)


def test_budget_combines_eligible_nodes_only():
    snapshot = SimpleNamespace(
        nodes=[
            node("a", 3, 1024),
            node("b", 1, 3072),
            node("c", 8, 8192, ready=False),
            node("d", 8, 8192, cordoned=True),
        ]
    )
    validate(snapshot, {}, zero, project(4000, 4096))
    for draft in (project(4001, 4096), project(4000, 4097)):
        with pytest.raises(HTTPException) as error:
            validate(snapshot, {}, zero, draft)
        assert error.value.status_code == 422
    snapshot.nodes[0].cordoned = None
    with pytest.raises(HTTPException) as error:
        validate(snapshot, {}, zero, project(100, 128))
    assert error.value.status_code == 503


def test_partial_recovery_above_budget():
    snapshot = SimpleNamespace(nodes=[node("a", 1, 1024)])
    projects = {"project-a": project(3000, 4096)}
    validate(snapshot, projects, zero, project(2500, 4096))
    validate(snapshot, projects, zero, previous_reserve=Reserve(cpuMillis=500, memoryMiB=128))
    for draft in (project(2500, 4097), project(3001, 4096), project(2500, 4096, 11)):
        with pytest.raises(HTTPException) as error:
            validate(snapshot, projects, zero, draft)
        assert error.value.status_code == 422


def test_production_uses_shared_capacity():
    dev = project(1000, 2048)
    both = Definition(
        **dev.model_dump(),
        production={**dev.development.model_dump(), "storageQuota": {"requestsGi": 30, "claims": 10}},
    )
    capacity = SimpleNamespace(nodes=[node("a", 1, 2048)])
    with pytest.raises(HTTPException, match="Insufficient"):
        validate(capacity, {dev.id: dev}, zero, both)
    capacity.nodes.append(node("b", 1, 2048))
    validate(capacity, {dev.id: dev}, zero, both)
