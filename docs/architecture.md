# Architecture

## 목표

이 저장소는 단일 K3s 서버에서 시작하되 다음 변경을 폴더 재배치 없이 수용하도록 설계합니다.

- workflow와 서비스 수 증가
- CPU/high-memory/GPU Prefect worker 추가
- Langfuse, Qdrant, vLLM 및 observability 추가
- Compose 개발 환경(`local`), K3s 개발 환경(`dev`), K3s 운영 환경(`prod`) 분리
- Helmfile에서 Flux GitOps로 전환

## 경계

| 경로 | 책임 |
|---|---|
| `services/` | 계속 실행되는 API와 Web |
| `workflows/` | 실행 후 종료되는 Prefect flow |
| `packages/` | 둘 이상의 컴포넌트가 실제 공유하는 SDK와 계약 |
| `deploy/` | Compose 개발 환경과 K3s 개발·운영 환경의 배포 리소스 및 환경 차이 |
| `infrastructure/` | K3s 자체 설치와 노드 설정 |
| `ops/` | 진단, 백업, 복구 runbook |
| `tests/` | 여러 컴포넌트를 가로지르는 검증 |

## 런타임 구조

서비스 간 계약은 같고 workflow 실행 인프라만 환경별로 다릅니다.

```text
Web -> API
          |-- Prefect API: workflow 실행 및 상태
          |-- MLflow API: experiment/model/metric
          `-- MinIO API: presigned upload/download

local (Compose 개발 환경): Client -> NGINX gateway:28080 -> Web/API/Prefect/MLflow/MinIO
                         Prefect Server -> Docker Work Pool -> Docker Worker -> Docker container
dev/prod (K3s 개발·운영 환경): Prefect Server -> Kubernetes Work Pool -> Kubernetes Worker -> Kubernetes Job
                                                                     |-- MLflow
                                                                     `-- MinIO

MLflow -> PostgreSQL (metadata)
       `-> MinIO/mlflow-artifacts (artifacts)

Prefect -> PostgreSQL (orchestration metadata)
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

Compose 개발 환경(`local`):

```text
services/*  -> docker compose up -> Docker container
workflows/* -> prefect.compose.yaml -> Docker Work Pool -> Docker container
```

K3s 개발·운영 환경(`dev`/`prod`):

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
workflows/<name>
  -> test
  -> container image build/push
  -> prefect deploy
  -> Prefect API deployment metadata
  -> Work Pool
  -> Kubernetes Job
```

GitHub Actions의 `deploy-k3s` workflow가 Helmfile을 실행합니다. Helmfile은 Prefect server와 Kubernetes worker를 설치합니다. 별도의 `deploy-prefect-workflows-k3s` workflow가 workflow 이미지를 빌드·push하고 immutable digest와 schedule/parameter를 `prefect deploy`로 등록합니다.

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

1. RAG: Qdrant와 `rag-indexing` workflow
2. LLM serving: GPU node, NVIDIA device plugin, vLLM
3. LLM observability: Redis/Valkey, ClickHouse, Langfuse
4. Platform observability: kube-prometheus-stack, Loki, OpenTelemetry Collector
5. 여러 클러스터/운영자: Flux HelmRelease로 전환

Langfuse 도입 시 PostgreSQL 외에도 ClickHouse, Redis/Valkey, S3-compatible storage를 함께 설계합니다.

## 현재 한계

- Compose와 K3s는 서로 다른 worker 구현을 사용하므로 CI에서 두 배포 정의를 모두 검증해야 합니다.
- 단일 K3s node는 control plane과 데이터 모두 single point of failure입니다.
- `local-path` PVC는 노드 로컬 디스크에 고정됩니다.
- Phase 1 MinIO는 standalone이며 복제 스토리지가 아닙니다.
- MinIO community chart 5.4.0은 초기 단일 노드용으로만 사용합니다. 운영 고도화 시 공식 Operator/Tenant 또는 외부 S3로 전환합니다.
- chart와 application 업그레이드 전에는 DB migration 및 rollback 가능성을 별도로 검토해야 합니다.
