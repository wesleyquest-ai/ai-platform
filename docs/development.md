# Development

## Compose 개발 환경 준비

필수 도구:

- Docker
- Docker Compose

Compose 개발 환경(`local`)은 K3s가 아니라 Docker Compose로 실행합니다. Python과 Node.js는 서비스 이미지 안에서 관리하므로 전체 스택을 실행할 때 호스트 설치가 필요하지 않습니다.

```bash
make compose-secrets-init
make compose-up STACK=mlops
make compose-status
make compose-smoke-test
```

`compose-secrets-init`은 Git에서 제외되는 `deploy/environments/local/compose.env`를 생성합니다. gateway 포트와 내부 host 이름을 바꾸려면 이 파일을 수정한 뒤 Web 이미지를 다시 빌드합니다.

Secret과 Compose 개발 환경 설정은 이 env 파일에서 관리합니다. Compose는 각 컨테이너에 필요한 값만 선택해서 주입하며, 실제 env 파일은 커밋하지 않습니다.

각 Compose 서비스에는 CPU와 메모리 limit/reservation 기본값이 있습니다. 서버 사양에 맞게 `compose.env`의 `*_CPU_LIMIT`, `*_MEMORY_LIMIT`, `*_CPU_RESERVATION`, `*_MEMORY_RESERVATION`을 조정합니다. 하드 limit 합계와 동시 실행 workflow 사용량을 고려해 호스트에는 운영체제와 Docker를 위한 여유 자원을 남겨야 합니다.

Prefect Docker worker가 생성하는 workflow 컨테이너는 Compose 서비스와 별개입니다. 해당 제한은 각 workflow의 `prefect.compose.yaml`에서 관리합니다. 현재 data-ingestion은 0.5 CPU/512MiB, training은 2 CPU/4GiB 상한을 사용합니다.

```bash
make compose-up
```

현재 구현된 Compose 진입점은 `deploy/compose/stacks/mlops.yaml`입니다. `metadata`와 `full` stack은 Metadata 도메인/API 계약 및 지원할 OpenMetadata/OpenSearch 버전을 확정한 뒤 추가합니다. Agent와 MCP는 각각 여러 구현체를 가질 수 있으며, 독립 lifecycle이 확인된 항목만 `services/agents/<name>` 또는 `services/mcp/<name>`의 Compose 서비스로 추가합니다. Compose에서는 NGINX gateway만 `GATEWAY_BIND_ADDRESS`의 `AI_PLATFORM_HTTP_PORT`에 공개합니다. 기본값은 `0.0.0.0:28080`이며 backend 서비스는 호스트 포트를 갖지 않습니다.

```dotenv
GATEWAY_BIND_ADDRESS=0.0.0.0
AI_PLATFORM_HTTP_PORT=28080
WEB_HOST=ai.internal
API_HOST=api.ai.internal
PREFECT_HOST=prefect.ai.internal
MLFLOW_HOST=mlflow.ai.internal
MINIO_CONSOLE_HOST=minio.ai.internal
NEXT_PUBLIC_API_BASE_URL=http://api.ai.internal:28080
API_CORS_ALLOWED_ORIGINS=["http://ai.internal:28080"]
```

### `local` Compose를 원격 서버에서 사용할 때

이 항목은 `deploy/environments/local` 설정으로 Docker Compose를 배포할 때만 적용됩니다. `local`은 배포 환경 이름이므로 Compose가 개발자 PC가 아닌 원격 개발 서버에서 실행되어도 여기에 해당합니다. K3s 운영 환경(`prod`)의 접속은 Ingress 설정을 따릅니다.

Compose gateway는 요청의 `Host` 헤더로 Web, API, Prefect, MLflow와 MinIO Console을 구분하는 가상 호스트 방식을 사용합니다. 따라서 `http://SERVER_IP:28080`처럼 IP 주소로 직접 접속하면 등록된 가상 호스트와 일치하지 않아 `404 Not Found`가 반환되는 것이 정상입니다.

접속하는 **클라이언트 PC**의 `hosts` 파일 또는 사내 DNS에 모든 이름을 Compose 서버 IP로 등록합니다. 원격 서버나 devcontainer의 `hosts` 파일이 아니라 실제로 브라우저를 실행하는 PC에 등록해야 합니다.

```text
SERVER_IP ai.internal api.ai.internal prefect.ai.internal mlflow.ai.internal minio.ai.internal
```

예를 들어 서버 IP가 `192.0.2.10`이면 다음과 같이 작성합니다.

```text
192.0.2.10 ai.internal api.ai.internal prefect.ai.internal mlflow.ai.internal minio.ai.internal
```

운영체제별 파일 위치는 다음과 같습니다.

- Linux/macOS: `/etc/hosts`
- Windows: `C:\Windows\System32\drivers\etc\hosts`

Linux/macOS에서는 관리자 권한으로 `/etc/hosts`를 편집합니다. Windows에서는 메모장 등 편집기를 관리자 권한으로 실행하여 해당 파일을 수정합니다. 등록 후 다음 주소로 접근합니다.

- Web: `http://ai.internal:28080`
- API: `http://api.ai.internal:28080`
- Prefect: `http://prefect.ai.internal:28080`
- MLflow: `http://mlflow.ai.internal:28080`
- MinIO Console: `http://minio.ai.internal:28080`

`hosts` 파일을 수정하기 전에 gateway 동작을 확인하려면 클라이언트에서 다음 명령을 실행합니다. `SERVER_IP`는 실제 서버 IP로 바꿉니다.

```bash
curl -H 'Host: ai.internal' http://SERVER_IP:28080/
```

이 요청은 정상인데 브라우저 접속이 실패한다면 클라이언트의 `hosts` 등록과 DNS 캐시를 확인합니다. 기존 서비스가 사용하는 서버의 `80`/`443` 포트에는 영향을 주지 않으며, AI Platform에는 반드시 `:28080`을 붙여 접근합니다.

NGINX는 원래 Host를 `X-Forwarded-Host`로 보존하고 Prefect와 MLflow에는 내부 허용 Host를 전달합니다. 관리 UI에는 아직 애플리케이션 인증이 없으므로 gateway 포트는 반드시 신뢰된 네트워크로 제한합니다. `AI_PLATFORM_HTTPS_PORT=28443`은 TLS 인증서가 준비된 뒤 사용할 예약값이며 현재 Compose는 HTTP만 공개합니다.

종료와 로그 확인:

```bash
make compose-logs
make compose-down
```

`compose-down`은 PostgreSQL과 MinIO named volume을 유지합니다. 로컬 데이터 삭제는 별도 승인 작업으로 취급합니다.

## Compose 개발 환경 Secret

Compose Secret은 다음 명령으로 안전한 임의 값을 생성합니다.

```bash
make compose-secrets-init
```

결과 파일은 다음 위치에 생성되고 Git에서 제외됩니다.

```text
deploy/environments/local/compose.env
```

## K3s 운영 환경 Secret

1. 환경별 age key를 생성합니다.
2. `deploy/.sops.yaml`의 placeholder를 public key로 교체합니다.
3. 샘플 Secret을 암호화합니다.

```bash
cp deploy/environments/prod/secrets.example.yaml /tmp/prod-secrets.yaml
sops --encrypt /tmp/prod-secrets.yaml > deploy/environments/prod/secrets.enc.yaml
```

암호화된 `secrets.enc.yaml`은 커밋하고 age private key는 커밋하지 않습니다.

## API

```bash
cd services/api
python -m venv .venv
. .venv/bin/activate
pip install -e '.[test]'
pytest
uvicorn api.main:app --reload --port 8080
```

## Web

Web 개발 규칙은 `services/web/AGENTS.md`에 있습니다. 주요 디렉터리 책임은 다음과 같습니다.

```text
app/                 route, page, layout, provider
features/            기능별 API, component, hook, schema, type
components/ui/       shadcn/ui primitive (비즈니스 로직 금지)
components/layout/   재사용 가능한 화면 골격
lib/api/             OpenAPI typed client와 API 주소 경계
lib/query/           공통 QueryClient 구성
generated/api/       OpenAPI 생성 결과 (직접 수정 금지)
tests/               Vitest와 Testing Library 테스트
```

```bash
cd services/web
npm ci
npm run api:generate
npm run dev
```

기본 개발 주소는 Web `http://localhost:3000`, FastAPI `http://localhost:8080`입니다. 브라우저 API 주소는 빌드 시 `NEXT_PUBLIC_API_BASE_URL`로 주입합니다. Server Component가 사용하는 내부 주소는 런타임 `API_INTERNAL_URL`로 설정합니다.

```bash
npm run api:check
npm run lint
npm run typecheck
npm test
npm run build
```

API 계약의 원본은 `packages/contracts/openapi/openapi.yaml`입니다. `generated/api`는 codegen 전용이므로 직접 수정하지 않습니다.

## 서비스 이미지

```bash
docker build -t registry.example.com/ai-platform/api:<git-sha> services/api
docker build --build-arg NEXT_PUBLIC_API_BASE_URL=https://api.example.com -t registry.example.com/ai-platform/web:<git-sha> services/web
docker push registry.example.com/ai-platform/api:<git-sha>
docker push registry.example.com/ai-platform/web:<git-sha>
```

registry가 준비되면 `deploy/environments/prod/apps/*.yaml`에 repository와 digest를 기록하고 `apps.enabled: true`로 변경합니다.

## Workflow

각 workflow는 `workflows/<domain>/<name>` 아래의 독립 Python package와 이미지를 가집니다. Compose 개발 환경(`local`)은 `prefect.compose.yaml`과 Docker worker를, K3s 운영 환경(`prod`)은 `prefect.yaml`과 Kubernetes worker를 사용합니다.

Compose 개발 환경 스택이 실행 중일 때:

```bash
make compose-workflow-deploy WORKFLOW=training
make compose-workflow-deploy WORKFLOW=data-ingestion
```

이 명령은 현재 workflow 소스를 worker에 동기화하고 이미지를 호스트 Docker에 빌드한 뒤 `docker-default` work pool에 deployment를 등록합니다. Docker worker는 workflow 컨테이너를 생성하기 위해 Docker socket을 사용하므로 신뢰된 개발 서버에서만 실행합니다.

예제 deployment는 `Asia/Seoul` 시간대를 명시한 cron schedule로 자동 실행됩니다.

- `data-ingestion/default`: 매일 01:00 (`0 1 * * *`)
- `training/default`: 매일 02:00 (`0 2 * * *`)

스케줄 변경은 `prefect.compose.yaml`과 `prefect.yaml`에 함께 반영하고 deployment를 다시 등록해야 합니다. 서버나 worker가 중단된 동안에는 예정된 실행이 정상적으로 처리되지 않을 수 있으므로 운영에서는 두 구성 요소를 상시 실행합니다.

K3s deployment 등록은 CI 또는 배포 runner에서 수행합니다.

```bash
cd workflows/mlops/training
export PREFECT_API_URL=http://localhost:4200/api
export WORKFLOW_IMAGE='registry.example.com/ai-platform/training@sha256:<digest>'
prefect --no-prompt deploy --prefect-file prefect.yaml --all
```

일반 배포는 수동 명령 대신 GitHub Actions의 `deploy-prefect-workflows-k3s`를 사용합니다. `prefect.yaml`은 이미지를 빌드하지 않고 immutable digest를 deployment에 등록하는 역할만 담당합니다.

`data-ingestion` 예제는 MinIO 자격증명이 필요합니다. Compose 개발 환경 검증에서는 Compose env를 사용하고, K3s 운영 환경에서는 custom Kubernetes base job template이 `workflow-minio-credentials` Secret을 Job에 주입합니다. Prefect deployment metadata에는 장기 자격증명을 저장하지 않습니다.

`training` 예제도 MLflow model artifact를 MinIO에 직접 업로드하므로 같은 자격증명 정책을 적용합니다.

각 Python 프로젝트는 `uv.lock`을 커밋합니다. 의존성을 변경한 경우 해당 디렉터리에서 아래 명령을 실행하고 `pyproject.toml`과 `uv.lock`을 함께 반영합니다.

```bash
uv lock
uv sync --frozen --extra test
uv run --frozen pytest
```

## 공유 패키지 원칙

코드는 다음 조건을 만족할 때만 `packages/platform-sdk`로 이동합니다.

- 두 개 이상의 서비스/workflow가 사용함
- 안정된 인터페이스를 가짐
- 개별 서비스의 비즈니스 로직이 아님

API/Web 계약은 `packages/contracts/openapi`를 원본으로 삼아 Python model과 TypeScript client를 생성합니다.
