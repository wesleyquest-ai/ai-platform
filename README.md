# AI Platform

MLOps와 Metadata Automation을 하나의 배포 체계로 운영하는 AI Platform 모노레포입니다. Compose 개발 환경(`local`)에서는 빠른 통합 테스트를 수행하고, K3s 운영 환경(`prod`)은 단일 노드에서 시작해 향후 multi-node와 GPU node로 확장합니다.

현재 구현 범위는 Phase 1입니다.

- K3s 단일 서버
- Helm + Helmfile 기반 배포
- Docker Compose 기반 개발·통합 환경
- PostgreSQL 메타데이터 저장소
- MinIO S3 호환 오브젝트 저장소
- Prefect Server와 Kubernetes Worker
- MLflow Tracking Server
- FastAPI와 Next.js App Router 기반 Web 서비스
- 독립 이미지로 실행되는 Prefect workflow 예제
- Metadata catalog, search, workflow와 automation을 수용할 stack 경계

현재 실행 가능한 배포는 `mlops` stack입니다. `metadata`, `ai-runtime`, `observability` stack은 경계만 정의되어 있으며, Metadata application 계약과 OpenMetadata/OpenSearch 등 upstream 지원 버전을 확정한 뒤 단계적으로 활성화합니다. 향후 Langfuse, Redis/Valkey, ClickHouse, Qdrant, vLLM과 GitOps(Flux)를 같은 경계 안에서 추가할 수 있습니다.

Web은 TypeScript strict, Tailwind CSS, shadcn/ui primitives, TanStack Query, React Hook Form, Zod와 OpenAPI codegen을 사용합니다.

## 플랫폼 범위

```text
AI Platform
├── Core: API, Web, Prefect, PostgreSQL, Gateway/Ingress
├── MLOps: MLflow, MinIO, ingestion/training workflow
├── Metadata: OpenMetadata, OpenSearch, metadata workflow/capability
├── Agents: 독립 배포되는 여러 domain/cross-domain agent runtime
├── MCP: 독립 배포되는 여러 MCP server
├── AI Runtime: vLLM 또는 외부 OpenAI-compatible endpoint
└── Observability: Langfuse, Prometheus, Grafana, Loki
```

Metadata는 AI Platform의 제품 영역입니다. Agent와 MCP는 각각 여러 개가 될
수 있으며 Metadata에만 종속되지 않습니다. 독립 lifecycle이 확인된 구현체는
각각 `services/agents/<name>`과 `services/mcp/<name>`에 두고, 일회성 작업과
공유 도메인 로직은 workflow/capability 경계를 따릅니다.

## 배포 방식

환경별 배포 경계는 다음과 같습니다.

```text
local (Compose 개발 환경)  Docker Compose + Docker worker
prod  (K3s 운영 환경)     GitHub Actions + K3s/Helmfile + Kubernetes worker
```

배포 방식(`compose`/`kubernetes`), 환경(`local`/`prod`), 기능 stack(`mlops`/`metadata`/`ai-runtime`/`observability`)은 서로 독립된 축입니다. Compose 개발 환경에는 Docker와 Docker Compose만 필요합니다. K3s 운영 환경에 배포하는 self-hosted GitHub Actions runner에는 `kubectl`, Helm, Helmfile, helm-diff, SOPS와 age가 필요합니다.

## Compose 개발 환경 빠른 시작

```bash
make compose-secrets-init
# 접속 PC의 hosts 파일에 아래 내부 이름을 서버 IP로 등록
make compose-up STACK=mlops
make compose-status
make compose-smoke-test
```

`local` Docker Compose 배포에서는 NGINX gateway만 Compose 호스트의 `28080`에 공개되고 나머지 서비스는 Compose network 내부에서만 접근됩니다. 여기서 `local`은 배포 환경 이름이며, Compose를 원격 개발 서버에서 실행하는 경우에도 동일한 구성을 사용합니다. 접속할 클라이언트의 `/etc/hosts` 또는 사내 DNS에 다음 이름을 Compose 서버 IP로 등록합니다.

```text
SERVER_IP ai.internal api.ai.internal prefect.ai.internal mlflow.ai.internal minio.ai.internal
```

IP 주소로 `http://SERVER_IP:28080`에 직접 접속하면 요청의 `Host`가 등록된 가상 호스트와 일치하지 않아 의도적으로 `404 Not Found`가 반환됩니다. `hosts` 파일의 운영체제별 위치와 등록 방법은 [개발 가이드의 local Compose 원격 접속 항목](docs/development.md#local-compose를-원격-서버에서-사용할-때)을 참고합니다.

- Web: <http://ai.internal:28080>
- API: <http://api.ai.internal:28080>
- Prefect: <http://prefect.ai.internal:28080>
- MLflow: <http://mlflow.ai.internal:28080>
- MinIO Console: <http://minio.ai.internal:28080>

관리 UI에는 아직 gateway 인증이 없으므로 `28080`은 신뢰된 폐쇄망과 방화벽 허용 대역에만 공개합니다. HTTPS용 권장 포트 `28443`은 인증서와 TLS 설정을 추가한 뒤 활성화합니다.

종료 시 named volume은 유지됩니다.

```bash
make compose-down
```

## 배포 경계

```text
local (Compose 개발 환경) services/*  -> Docker Compose -> Docker container
local (Compose 개발 환경) workflows/* -> prefect.compose.yaml -> Docker Work Pool -> Docker container
prod (K3s 운영 환경) services/*  -> Docker image -> Helm chart -> Helmfile -> K3s Deployment
prod (K3s 운영 환경) workflows/* -> prefect.yaml -> Kubernetes Work Pool -> Kubernetes Job
```

Compose와 K3s는 같은 서비스 이미지와 환경변수 계약을 사용합니다. 실행 인프라만 Compose 개발 환경의 Docker worker와 K3s 운영 환경의 Kubernetes worker로 구분합니다. Helmfile은 Prefect 인프라를 설치하지만 workflow deployment 자체를 등록하지 않습니다.

## 문서

- [아키텍처](docs/architecture.md)
- [개발 가이드](docs/development.md)
- [운영 가이드](docs/operations.md)
- [Metadata stack](docs/metadata.md)
- [K3s 설치](infrastructure/k3s/README.md)
- [ADR-0001: Helmfile 우선 도입](docs/adr/0001-helmfile-before-flux.md)
- [ADR-0002: 상태 저장 서비스](docs/adr/0002-stateful-services.md)
- [ADR-0003: 기능 Stack과 prod-only K3s](docs/adr/0003-platform-stacks-and-prod-only-k3s.md)

## 주요 명령

```bash
make help
make validate
make compose-secrets-init
make compose-up STACK=mlops
make compose-smoke-test
make compose-workflow-deploy WORKFLOW=training
make compose-down
make diff ENV=prod
make deploy ENV=prod
make workflow-deploy WORKFLOW=training
```

K3s 운영 환경의 플랫폼 배포는 `.github/workflows/deploy-k3s.yaml`, workflow 이미지와 schedule 등록은 `.github/workflows/deploy-prefect-workflows-k3s.yaml`에서 수행합니다. 두 workflow는 GitHub의 `prod` Environment 승인과 Secret을 사용합니다. `make deploy`는 장애 대응과 사전 검증을 위한 동일 진입점입니다. `compose-down`은 named volume을, `destroy`는 PVC를 자동 삭제하지 않습니다.
