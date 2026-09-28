# Architecture

## 목표

이 저장소는 MLOps와 Metadata Automation을 하나의 AI Platform으로 구성합니다. 단일 K3s 운영 서버에서 시작하되 다음 변경을 폴더 재배치 없이 수용하도록 설계합니다.

- workflow와 서비스 수 증가
- Metadata catalog, search, workflow와 automation 추가
- CPU/high-memory/GPU Prefect worker 추가
- Langfuse, Qdrant, vLLM 및 observability 추가
- Compose 개발 환경(`local`)과 K3s 운영 환경(`prod`) 분리
- Helmfile에서 Flux GitOps로 전환

배포 방식, 환경과 기능 stack은 독립된 축입니다.

| 축 | 값 |
|---|---|
| 배포 방식 | Compose, Kubernetes(K3s) |
| 환경 | `local`, `prod` |
| 기능 stack | `core`, `mlops`, `metadata`, `ai-runtime`, `observability` |

`full`은 별도 서비스 정의가 아니라 활성화된 stack의 합집합입니다. 현재 구현된 실행 stack은 `core + mlops`이며 Metadata 관련 stack은 upstream 버전과 애플리케이션 이미지가 확정된 뒤 활성화합니다.

## 경계

| 경로 | 책임 |
|---|---|
| `services/` | 독립 lifecycle이 확인된 API, Web, agent와 MCP server |
| `workflows/` | 도메인별로 실행 후 종료되는 Prefect flow |
| `packages/` | 둘 이상의 컴포넌트가 실제 공유하는 SDK와 계약 |
| `deploy/compose/` | Compose 개발 환경과 stack 진입점 |
| `deploy/kubernetes/` | Kubernetes base, Helm chart, addon과 Helmfile |
| `deploy/environments/` | `local`과 `prod` 환경 차이 및 암호화된 Secret |
| `infrastructure/` | K3s 자체 설치와 노드 설정 |
| `ops/` | 진단, 백업, 복구 runbook |
| `tests/` | 여러 컴포넌트를 가로지르는 검증 |

## 런타임 구조

서비스 간 계약은 같고 workflow 실행 인프라만 환경별로 다릅니다.

```text
Web -> Platform API
             |-- Prefect API: workflow 실행 및 상태
             |-- MLOps: MLflow / MinIO
             `-- Metadata: OpenMetadata / OpenSearch / capability

local (Compose 개발 환경): Client -> NGINX gateway:28080 -> Web/API/Prefect/MLflow/MinIO
                         Prefect Server -> Docker Work Pool -> Docker Worker -> Docker container
prod (K3s 운영 환경): Prefect Server -> Kubernetes Work Pool -> Kubernetes Worker -> Kubernetes Job
                                                              |-- MLOps stack
                                                              `-- Metadata stack

MLflow -> PostgreSQL (metadata)
       `-> MinIO/mlflow-artifacts (artifacts)

Prefect -> PostgreSQL (orchestration metadata)

Metadata workflow (planned):
OpenMetadata ingestion -> changed asset detection -> automated analysis
                       -> enrichment/classification -> OpenMetadata update
```

Web은 Prefect, MLflow, MinIO에 직접 연결하지 않습니다. 인증과 권한, 외부 API 변화는 API 계층에서 흡수합니다.

Web은 Next.js App Router를 사용합니다. 페이지와 레이아웃은 Server Component가 기본이고, 사용자 상호작용이나 브라우저 캐시가 필요한 feature만 Client Component와 TanStack Query를 사용합니다. 브라우저는 공개 FastAPI 주소로 직접 요청하며 Next.js Route Handler를 일반 프록시로 사용하지 않습니다. `/healthz`와 향후 인증/session 또는 명시적인 BFF 경계만 예외입니다.

```text
packages/contracts/openapi/openapi.yaml
  -> openapi-typescript
  -> services/web/generated/api (수정 금지)
  -> features/*/api
  -> TanStack Query 또는 Server Component
```

## 빌드 및 배포 흐름

Compose 개발 환경(`local`, 현재 `mlops` stack):

```text
services/*        -> docker compose up -> Docker container
workflows/mlops/* -> prefect.compose.yaml -> Docker Work Pool -> Docker container
```

K3s 운영 환경(`prod`):

장기 실행 서비스:

```text
services/api, services/web
  -> test
  -> container image build/push
  -> environment image digest update
  -> helmfile apply
  -> Kubernetes Deployment
```

Prefect workflow:

```text
workflows/<domain>/<name>
  -> test
  -> container image build/push
  -> prefect deploy
  -> Prefect API deployment metadata
  -> Work Pool
  -> Kubernetes Job
```

GitHub Actions의 `deploy-k3s` workflow가 Helmfile을 실행합니다. Helmfile은 Prefect server와 Kubernetes worker를 설치합니다. 별도의 `deploy-prefect-workflows-k3s` workflow가 workflow 이미지를 빌드·push하고 immutable digest와 schedule/parameter를 `prefect deploy`로 등록합니다.

## Stack 소유권

```text
core
├── PostgreSQL
├── Prefect Server / Worker
├── Platform API / Web
└── Gateway 또는 Ingress

mlops
├── MLflow
├── MinIO
└── workflows/mlops/*

metadata (planned)
├── OpenMetadata / OpenSearch
├── workflows/metadata/*
├── packages/metadata-capabilities/*
└── 필요한 agent/MCP runtime 조합

agents (cross-stack)
└── services/agents/<name>/*

mcp (cross-stack)
└── services/mcp/<name>/*

ai-runtime (planned): vLLM 또는 외부 OpenAI-compatible endpoint
observability (planned): Langfuse, Prometheus, Grafana, Loki
```

Prefect는 stack마다 다시 설치하지 않습니다. 필요하면 `mlops-default`, `metadata-default`, `metadata-gpu`처럼 Work Pool을 분리합니다. Prefect는 batch/job orchestration을 담당하고, 향후 agent 역할에서 LangGraph를 사용한다면 agent 내부 orchestration만 담당합니다.

Metadata capability는 `packages/metadata-capabilities` 아래에서
`enrichment`, `classification`, `legal-mapping`, `disclosure` 경계로
관리합니다. 처음에는 실제 첫 소비자 내부에서 구현하고 API, workflow 또는
향후 agent/MCP 역할 중 둘 이상이 안정된 인터페이스를 공유할 때만 공용
capability package로 승격합니다. Agent와 MCP는 각각 여러 개가 될 수 있으며
Metadata에만 종속되지 않습니다. 독립 이미지, network, scaling 또는 보안
lifecycle이 확인된 구현체만 `services/agents/<name>` 또는
`services/mcp/<name>`에 둡니다.

## 데이터 소유권

PostgreSQL 인스턴스는 Phase 1에서 공유하지만 DB와 사용자를 분리합니다.

```text
prefect database / prefect user
mlflow database  / mlflow user
```

MinIO bucket은 목적별로 분리합니다.

```text
mlflow-artifacts
datasets
models
checkpoints
prefect-results
user-uploads
```

Phase 1 MLflow는 server-proxied artifact access를 사용합니다. Workflow는 MLflow API만 호출하고 MLflow server가 MinIO에 씁니다. 데이터 ingestion처럼 MinIO 직접 접근이 필요한 flow만 별도 제한 계정을 사용합니다.

## Namespace와 권한

```text
ai-platform: PostgreSQL, MinIO, Prefect, MLflow, API, Web
ai-jobs:     Prefect가 생성하는 일회성 Job
```

Prefect Worker ServiceAccount는 `ai-jobs`에 Job/Pod/Secret을 다루는 namespace-scoped 권한만 가집니다. Worker는 flow-run 환경변수를 per-job Secret으로 이동하도록 설정되어 Job manifest의 평문 노출을 줄입니다. Custom base job template은 workload용 `workflow-minio-credentials`와 registry용 `workflow-registry-credentials`를 이름으로 참조하며 실제 Secret 값은 Prefect deployment metadata에 넣지 않습니다.

## 확장 순서

1. OpenMetadata API 계약과 Metadata capability
2. OpenMetadata/OpenSearch와 metadata workflow
3. 독립 lifecycle이 필요한 agent와 MCP server runtime
4. LLM serving: GPU node, NVIDIA device plugin, vLLM
5. LLM observability: Redis/Valkey, ClickHouse, Langfuse
6. Platform observability: kube-prometheus-stack, Loki, OpenTelemetry Collector
7. 여러 클러스터/운영자: Flux HelmRelease로 전환

Langfuse 도입 시 PostgreSQL 외에도 ClickHouse, Redis/Valkey, S3-compatible storage를 함께 설계합니다.

## 현재 한계

- Compose와 K3s는 서로 다른 worker 구현을 사용하므로 CI에서 두 배포 정의를 모두 검증해야 합니다.
- 장기 실행 K3s dev/staging 환경이 없으므로 운영 배포 전 정적 렌더링과 임시 Kubernetes 설치 검증이 필요합니다.
- Metadata, AI Runtime과 observability stack은 아직 배포 release가 구현되지 않았습니다.
- 단일 K3s node는 control plane과 데이터 모두 single point of failure입니다.
- `local-path` PVC는 노드 로컬 디스크에 고정됩니다.
- Phase 1 MinIO는 standalone이며 복제 스토리지가 아닙니다.
- MinIO community chart 5.4.0은 초기 단일 노드용으로만 사용합니다. 운영 고도화 시 공식 Operator/Tenant 또는 외부 S3로 전환합니다.
- chart와 application 업그레이드 전에는 DB migration 및 rollback 가능성을 별도로 검토해야 합니다.
