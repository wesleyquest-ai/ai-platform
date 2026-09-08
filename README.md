# AI Platform

로컬에서는 Docker Compose로 개발하고 dev/prod에서는 K3s 위에 Prefect, MLflow, MinIO, PostgreSQL, API와 Web을 배포하는 MLOps/LLMOps 플랫폼 모노레포입니다.

현재 구현 범위는 Phase 1입니다.

- K3s 단일 서버
- Helm + Helmfile 기반 배포
- Docker Compose 기반 로컬 통합 환경
- PostgreSQL 메타데이터 저장소
- MinIO S3 호환 오브젝트 저장소
- Prefect Server와 Kubernetes Worker
- MLflow Tracking Server
- FastAPI와 Next.js App Router 기반 Web 서비스
- 독립 이미지로 실행되는 Prefect workflow 예제

향후 Langfuse, Redis/Valkey, ClickHouse, Qdrant, vLLM과 GitOps(Flux)를 같은 경계 안에서 추가할 수 있습니다.

Web은 TypeScript strict, Tailwind CSS, shadcn/ui primitives, TanStack Query, React Hook Form, Zod와 OpenAPI codegen을 사용합니다.

## 배포 방식

환경별 배포 경계는 다음과 같습니다.

```text
local              Docker Compose + Docker worker
dev/prod            GitHub Actions + K3s/Helmfile + Kubernetes worker
```

로컬 개발에는 Docker와 Docker Compose만 필요합니다. dev/prod K3s에 배포하는 self-hosted GitHub Actions runner에는 `kubectl`, Helm, Helmfile, helm-diff, SOPS와 age가 필요합니다.

## 로컬 빠른 시작

```bash
make compose-secrets-init
# 직접 서버 IP로 접근한다면 compose.env의 NEXT_PUBLIC_API_BASE_URL과
# API_CORS_ALLOWED_ORIGINS를 서버 IP 기준으로 수정
make compose-up
make compose-status
make compose-smoke-test
```

Web/API는 기본적으로 원격 서버의 모든 인터페이스에 공개됩니다.

- Web: `http://SERVER_IP:23000`
- API: `http://SERVER_IP:28080`

직접 접속할 때는 `deploy/environments/local/compose.env`를 다음처럼 서버 주소에 맞춥니다.

```dotenv
PUBLIC_BIND_ADDRESS=0.0.0.0
NEXT_PUBLIC_API_BASE_URL=http://SERVER_IP:28080
API_CORS_ALLOWED_ORIGINS=["http://SERVER_IP:23000"]
```

Prefect, MLflow, MinIO Console은 인증되지 않은 관리 UI이므로 기본적으로 loopback에만 열립니다. 개발 PC에서는 SSH local forwarding을 사용합니다.

```bash
ssh -N \
  -L 24200:127.0.0.1:24200 \
  -L 25000:127.0.0.1:25000 \
  -L 29001:127.0.0.1:29001 \
  user@development-server
```

- Prefect: <http://localhost:24200>
- MLflow: <http://localhost:25000>
- MinIO Console: <http://localhost:29001>

관리 UI도 외부에서 직접 접근해야 할 때만 `MANAGEMENT_BIND_ADDRESS=0.0.0.0`으로 변경하고 방화벽과 인증 정책을 함께 적용합니다.
Prefect UI의 API 주소는 `/api` 상대 경로를 사용하므로 SSH tunnel, 서버 IP 또는 도메인 중 어떤 주소로 접속해도 같은 origin의 Prefect API를 사용합니다.
MLflow를 직접 공개할 때는 `MLFLOW_ALLOWED_HOSTS=SERVER_IP:25000`과 `MLFLOW_CORS_ALLOWED_ORIGINS=http://SERVER_IP:25000`을 지정합니다. 개발 편의를 위해 `*`를 사용할 수 있지만 반드시 방화벽으로 접근을 제한합니다.

종료 시 named volume은 유지됩니다.

```bash
make compose-down
```

## 배포 경계

```text
local services/*  -> Docker Compose -> Docker container
local workflows/* -> prefect.compose.yaml -> Docker Work Pool -> Docker container
dev/prod services/*  -> Docker image -> Helm chart -> Helmfile -> K3s Deployment
dev/prod workflows/* -> prefect.yaml -> Kubernetes Work Pool -> Kubernetes Job
```

Compose와 K3s는 같은 서비스 이미지와 환경변수 계약을 사용합니다. 실행 인프라만 로컬 Docker worker와 dev/prod Kubernetes worker로 구분합니다. Helmfile은 Prefect 인프라를 설치하지만 workflow deployment 자체를 등록하지 않습니다.

## 문서

- [아키텍처](docs/architecture.md)
- [개발 가이드](docs/development.md)
- [운영 가이드](docs/operations.md)
- [K3s 설치](infrastructure/k3s/README.md)
- [ADR-0001: Helmfile 우선 도입](docs/adr/0001-helmfile-before-flux.md)
- [ADR-0002: 상태 저장 서비스](docs/adr/0002-stateful-services.md)

## 주요 명령

```bash
make help
make validate
make compose-secrets-init
make compose-up
make compose-smoke-test
make compose-workflow-deploy WORKFLOW=training
make compose-down
make diff ENV=dev
make deploy ENV=dev
make workflow-deploy WORKFLOW=training
```

dev/prod K3s 배포는 `.github/workflows/deploy-k3s.yaml`에서 수행합니다. `make deploy`는 장애 대응과 사전 검증을 위한 동일 진입점입니다. `compose-down`은 named volume을, `destroy`는 PVC를 자동 삭제하지 않습니다.
