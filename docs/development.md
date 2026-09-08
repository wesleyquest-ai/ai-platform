# Development

## 로컬 준비

필수 도구:

- Docker
- Docker Compose

로컬 통합 환경은 K3s가 아니라 Docker Compose로 실행합니다. Python과 Node.js는 서비스 이미지 안에서 관리하므로 전체 스택을 실행할 때 호스트 설치가 필요하지 않습니다.

```bash
make compose-secrets-init
make compose-up
make compose-status
make compose-smoke-test
```

`compose-secrets-init`은 Git에서 제외되는 `deploy/environments/local/compose.env`를 생성합니다. 포트와 공개 URL을 바꾸려면 이 파일을 수정한 뒤 Web 이미지를 다시 빌드합니다.

Secret과 로컬 설정은 이 env 파일에서 관리합니다. Compose는 각 컨테이너에 필요한 값만 선택해서 주입하며, 실제 env 파일은 커밋하지 않습니다.

```bash
make compose-up
```

Web/API는 `PUBLIC_BIND_ADDRESS=0.0.0.0`이 기본이므로 서버 IP로 직접 접근할 수 있습니다. 먼저 env 파일의 브라우저 주소와 CORS origin을 실제 서버 IP로 설정합니다.

```dotenv
PUBLIC_BIND_ADDRESS=0.0.0.0
NEXT_PUBLIC_API_BASE_URL=http://SERVER_IP:28080
API_CORS_ALLOWED_ORIGINS=["http://SERVER_IP:23000"]
```

기본 접근 포트:

- Web: `http://SERVER_IP:23000`
- API: `http://SERVER_IP:28080`
- Prefect: `http://localhost:24200`
- MLflow: `http://localhost:25000`
- MinIO Console: `http://localhost:29001`

Prefect, MLflow, MinIO Console은 `MANAGEMENT_BIND_ADDRESS=127.0.0.1`이 기본입니다. 개발 PC에서 원격 서버를 사용하는 경우 관리 UI에만 SSH tunnel을 엽니다.

```bash
ssh -N \
  -L 24200:127.0.0.1:24200 \
  -L 25000:127.0.0.1:25000 \
  -L 29001:127.0.0.1:29001 \
  user@development-server
```

관리 UI도 직접 공개해야 할 때는 `MANAGEMENT_BIND_ADDRESS=0.0.0.0`으로 변경할 수 있습니다. 인증 기능이 없는 상태에서는 신뢰된 네트워크와 방화벽으로 접근을 제한합니다.
`PREFECT_PUBLIC_API_URL=/api`는 브라우저가 현재 Prefect UI와 같은 IP 또는 도메인의 API를 사용하게 하므로 원격 접속 주소를 별도로 하드코딩하지 않습니다.

MLflow는 DNS rebinding 방지를 위해 `Host` 헤더를 검사합니다. 직접 공개할 때는 외부 브라우저가 사용하는 주소를 포트와 함께 허용합니다.

```dotenv
MLFLOW_ALLOWED_HOSTS=SERVER_IP:25000
MLFLOW_CORS_ALLOWED_ORIGINS=http://SERVER_IP:25000
```

`MLFLOW_ALLOWED_HOSTS=*`는 모든 Host 헤더를 허용하므로 방화벽으로 접근자를 제한한 개발 환경에서만 사용합니다.

종료와 로그 확인:

```bash
make compose-logs
make compose-down
```

`compose-down`은 PostgreSQL과 MinIO named volume을 유지합니다. 로컬 데이터 삭제는 별도 승인 작업으로 취급합니다.

## Local Secret

Compose Secret은 다음 명령으로 안전한 임의 값을 생성합니다.

```bash
make compose-secrets-init
```

결과 파일은 다음 위치에 생성되고 Git에서 제외됩니다.

```text
deploy/environments/local/compose.env
```

## dev/prod Secret

1. 환경별 age key를 생성합니다.
2. `deploy/.sops.yaml`의 placeholder를 public key로 교체합니다.
3. 샘플 Secret을 암호화합니다.

```bash
cp deploy/environments/dev/secrets.example.yaml /tmp/dev-secrets.yaml
sops --encrypt /tmp/dev-secrets.yaml > deploy/environments/dev/secrets.enc.yaml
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

registry가 준비되면 환경의 `apps/*.yaml`에 repository와 digest를 기록하고 `apps.enabled: true`로 변경합니다.

## Workflow

각 workflow는 독립 Python package와 이미지를 가집니다. 로컬은 `prefect.compose.yaml`과 Docker worker를, dev/prod는 `prefect.yaml`과 Kubernetes worker를 사용합니다.

로컬 Compose 스택이 실행 중일 때:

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
cd workflows/training
export PREFECT_API_URL=http://localhost:4200/api
export WORKFLOW_IMAGE=registry.example.com/ai-platform/training
export IMAGE_TAG="$(git rev-parse --short HEAD)"
prefect deploy --all
```

`data-ingestion` 예제는 MinIO 자격증명이 필요합니다. 로컬 검증에서는 환경변수를 제공할 수 있지만, 공유/운영 환경에서는 Prefect deployment metadata에 장기 자격증명을 직접 저장하지 말고 Kubernetes Secret을 참조하는 custom base job template 또는 Secret block 정책을 적용합니다.

`training` 예제도 MLflow model artifact를 MinIO에 직접 업로드하므로 같은 자격증명 정책을 적용합니다.

## 공유 패키지 원칙

코드는 다음 조건을 만족할 때만 `packages/platform-sdk`로 이동합니다.

- 두 개 이상의 서비스/workflow가 사용함
- 안정된 인터페이스를 가짐
- 개별 서비스의 비즈니스 로직이 아님

API/Web 계약은 `packages/contracts/openapi`를 원본으로 삼아 Python model과 TypeScript client를 생성합니다.
