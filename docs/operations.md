# Operations

## 배포 경계

Compose 개발 환경(`local`)은 Docker Compose로 실행합니다. 장기 실행 Kubernetes 환경은 K3s 운영 환경(`prod`) 하나만 유지하며 GitHub Actions의 `deploy-k3s` workflow가 배포 진입점입니다. Compose 파일은 K3s 운영 배포에 사용하지 않습니다.

K3s runner는 대상 클러스터에 접근할 수 있는 `self-hosted`, `linux`, `k3s` label을 가져야 합니다. GitHub Environment에 SOPS 복호화용 `SOPS_AGE_KEY`를 저장하고, 환경 승인 규칙을 적용합니다. 이미지 repository와 immutable digest는 배포 전에 `deploy/environments/<env>/apps/*.yaml`에 반영되어 있어야 합니다.

Prefect workflow 이미지 배포를 위해 같은 GitHub Environment에 다음 값을 설정합니다.

| 종류 | 이름 | 예시/용도 |
|---|---|---|
| Variable | `WORKFLOW_IMAGE_PREFIX` | `registry.example.com/ai-platform` |
| Secret | `REGISTRY_USERNAME` | 이미지 push/pull 계정 |
| Secret | `REGISTRY_PASSWORD` | 이미지 push/pull 비밀번호 또는 token |

API/Web Ingress는 chart에서 기본 비활성화되어 있습니다. 대상 서버의 도메인 또는 IP 라우팅 방식이 확정되면 `deploy/environments/prod/apps/*.yaml`에서 Ingress host/TLS를 설정해 활성화합니다. GitHub Actions workflow는 환경 파일을 임의로 바꾸지 않고 커밋된 배포 정의만 적용합니다.

운영에 포함할 기능은 `deploy/environments/prod/platform.yaml`의 stack 설정으로 선언합니다. 현재 실제 release가 구현된 기능은 `mlops`입니다. `metadata`는 OpenMetadata/OpenSearch와 Metadata workflow/capability 계약이 확정될 때까지 비활성화합니다. 여러 agent와 MCP server 중 독립 runtime 요건이 확인된 항목만 이름별 image와 release로 추가합니다. `aiRuntime`과 `observability`도 지원 버전과 이미지가 확정될 때까지 비활성화합니다.

## K3s 배포

GitHub Actions에서 `deploy-k3s` workflow를 실행합니다. 대상은 GitHub `prod` Environment로 고정되며 플랫폼 release에 대해 순서대로 `diff`, `deploy`, `status`, `smoke-test`를 실행합니다.

플랫폼이 준비된 뒤 `deploy-prefect-workflows-k3s` workflow에서 `all` 또는 특정 workflow를 선택합니다. 대상은 `prod`로 고정됩니다. 이 workflow는 이미지를 `${GITHUB_SHA}` tag로 빌드해 registry에 push하고, registry가 반환한 immutable digest를 사용해 Prefect deployment와 cron schedule을 등록합니다. 배포 runner에는 Docker CLI와 대상 K3s 클러스터에 접근 가능한 `kubectl`이 필요합니다.

Kubernetes Job은 `workflow-registry-credentials`로 이미지를 pull하고 `workflow-minio-credentials`를 환경변수로 참조합니다. Registry 비밀번호와 MinIO 키는 Prefect deployment metadata 또는 Git에 저장하지 않습니다.

장애 대응 또는 runner 검증을 위한 동일한 수동 명령은 다음과 같습니다.

```bash
make diff ENV=prod
make deploy ENV=prod
make status
make smoke-test
```

적용 순서는 다음과 같습니다.

1. `kubectl apply -k deploy/kubernetes/base`
2. core: `platform-config`, PostgreSQL, Prefect Server/Worker
3. mlops: MinIO, MLflow
4. apps: API와 Web
5. 향후 metadata, ai-runtime, observability stack

`needs`가 Helm release 순서를 보장합니다. Stateful release에는 전역 `atomic`을 적용하지 않으며 API/Web과 `platform-config`에만 개별 적용합니다.

## 접근

관리 UI는 기본적으로 외부 Ingress에 노출하지 않습니다.

```bash
make port-forward
```

Ingress를 활성화하기 전 TLS, 인증, 허용 host와 NetworkPolicy를 결정합니다.

## 버전 업그레이드

장기 실행 dev/staging 클러스터가 없으므로 운영 변경에는 더 엄격한 사전 검증과 승인이 필요합니다.

1. chart/app 릴리스 노트와 DB migration을 확인합니다.
2. 별도 작업 브랜치에서 Helm dependency lock을 갱신합니다.
3. `make validate`와 모든 활성 stack의 렌더링 검증을 수행합니다.
4. 가능하면 임시 kind/k3d 클러스터에서 설치 및 smoke test를 수행합니다.
5. `helmfile diff` 결과와 immutable image digest를 검토합니다.
6. PostgreSQL, MinIO, K3s datastore 외부 백업을 확인합니다.
7. GitHub `prod` Environment 승인을 거쳐 유지보수 시간에 배포합니다.

DB migration이 포함된 release는 Helm rollback만으로 안전하게 복구된다고 가정하지 않습니다.

## Workflow 소스와 스케줄 변경

- 소스 또는 Python 의존성 변경: 해당 `pyproject.toml` 디렉터리에서 `uv lock`을 실행하고 lock 파일을 함께 커밋한 뒤 `deploy-prefect-workflows-k3s`를 실행합니다.
- `prefect.yaml` 스케줄/parameter 변경: 이미지를 다시 빌드할 필요가 없는 변경이어도 현재 Action은 하나의 검증 가능한 배포 단위로 새 이미지를 만들고 deployment metadata를 다시 등록합니다.
- Compose 개발 환경: 변경 후 `make compose-workflow-deploy WORKFLOW=<name>`을 다시 실행합니다.

Action이 실패하면 기존 Prefect deployment와 기존 digest 이미지는 유지됩니다. Registry tag가 아니라 등록된 digest를 기준으로 어떤 코드가 실행되는지 확인합니다.

## 백업

| 대상 | Phase 1 방식 | 주의점 |
|---|---|---|
| PostgreSQL | `pg_dump` + 외부 보관 | Prefect/MLflow DB와 roles 포함 |
| MinIO | 외부 S3/다른 서버로 복제 | 같은 노드만 사용하면 백업이 아님 |
| K3s SQLite | `server/db`와 server token | 일관된 복사를 위해 K3s 중지 |
| K3s embedded etcd | `k3s etcd-snapshot` | SQLite 구성에는 해당하지 않음 |

server token은 datastore의 기밀 데이터 복구에 필요하므로 반드시 함께 보호합니다.

## 장애 확인 순서

```bash
make status
make logs
kubectl get events -n ai-platform --sort-by=.lastTimestamp
kubectl get events -n ai-jobs --sort-by=.lastTimestamp
```

### Prefect Job이 생성되지 않음

```bash
kubectl auth can-i create jobs \
  --as system:serviceaccount:ai-platform:prefect-worker-cpu-default \
  -n ai-jobs
```

Work Pool 이름, worker online 상태, `ai-jobs` quota도 확인합니다.

### MLflow artifact 저장 실패

1. `mlflow-s3-credentials` 존재 여부
2. MinIO endpoint DNS
3. `mlflow-artifacts` bucket 존재 여부
4. MinIO 용량/PVC 상태
5. MLflow와 MinIO 로그

### PostgreSQL 재배포 후 인증 실패

PVC에 저장된 기존 비밀번호와 Secret 변경 여부를 확인합니다. 운영 중 Secret을 임의로 재생성하지 않습니다. 비밀번호 회전은 DB role 변경과 Secret 변경을 하나의 runbook으로 수행합니다.

## 삭제

```bash
make destroy ENV=prod
```

Helm release 삭제 후에도 PVC는 남을 수 있습니다. PVC와 백업 삭제는 별도 승인 작업으로 취급합니다.
