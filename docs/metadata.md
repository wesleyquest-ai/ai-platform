# Metadata stack

Metadata는 MLOps와 나란히 AI Platform을 구성하는 최상위 capability
stack입니다. 하나의 Metadata Agent 프로세스가 Metadata 영역 전체를 대표하지
않습니다.

```text
AI Platform
└── Metadata stack
    ├── Metadata catalog and governance: OpenMetadata
    ├── Search and indexing: OpenSearch
    ├── Batch orchestration: Prefect metadata workflows
    ├── Domain logic: metadata capabilities
    └── Access and automation: 필요한 agent와 MCP server를 조합
```

Agent와 MCP는 각각 여러 개가 생길 수 있고 Metadata에만 종속되지 않습니다.
명확한 image, network, scaling 또는 보안 경계를 가지며 독립 배포되는 경우
각각 `services/agents/<name>`과 `services/mcp/<name>`에 둡니다. 그 전에는
다음 원칙을 적용합니다.

- 공유 Metadata 도메인 로직은 `packages/metadata-capabilities`에 둡니다.
- batch와 schedule 처리는 `workflows/metadata`에 둡니다.
- 독립 lifecycle이 필요 없는 HTTP 기능은 기존 Platform API를 확장합니다.
- upstream runtime dependency는 `deploy/kubernetes/addons`와 대응하는
  Compose stack에서 관리합니다.

첫 구현에서는 OpenMetadata API 계약과 지원할 OpenMetadata/OpenSearch 버전을
먼저 확정합니다. 이후 필요한 agent와 MCP server를 식별하고 각각 별도
application image와 lifecycle이 필요한지 판단합니다.
