# Operations

## 배포 경계

로컬 개발은 Docker Compose로 실행합니다. dev/prod 운영 배포는 K3s와 Helmfile만 사용하며 GitHub Actions의 `deploy-k3s` workflow가 배포 진입점입니다. Compose 파일을 dev/prod 서버 배포에 사용하지 않습니다.

K3s runner는 대상 클러스터에 접근할 수 있는 `self-hosted`, `linux`, `k3s` label을 가져야 합니다. GitHub Environment에 SOPS 복호화용 `SOPS_AGE_KEY`를 저장하고, 환경 승인 규칙을 적용합니다. 이미지 repository와 immutable digest는 배포 전에 `deploy/environments/<env>/apps/*.yaml`에 반영되어 있어야 합니다.

API/Web Ingress는 chart에서 기본 비활성화되어 있습니다. 대상 서버의 도메인 또는 IP 라우팅 방식이 확정되면 `deploy/environments/<env>/apps/*.yaml`에서 Ingress host/TLS를 설정해 활성화합니다. GitHub Actions workflow는 환경 파일을 임의로 바꾸지 않고 커밋된 배포 정의만 적용합니다.

## K3s 배포

GitHub Actions에서 `deploy-k3s` workflow를 선택하고 `dev` 또는 `prod` 환경을 지정합니다. workflow는 플랫폼 release에 대해 순서대로 `diff`, `deploy`, `status`, `smoke-test`를 실행합니다. Prefect workflow 이미지 빌드와 deployment metadata 등록은 각 workflow의 `prefect.yaml`을 사용하는 별도 CI 단계가 담당합니다.

장애 대응 또는 runner 검증을 위한 동일한 수동 명령은 다음과 같습니다.

```bash
make diff ENV=dev
make deploy ENV=dev
make status
make smoke-test
```

적용 순서는 다음과 같습니다.

1. `kubectl apply -k deploy/base`
2. `platform-config`
3. PostgreSQL과 MinIO
4. Prefect Server
5. Prefect Worker
6. MLflow
7. API와 Web(활성화된 환경만)

`needs`가 Helm release 순서를 보장합니다. Stateful release에는 전역 `atomic`을 적용하지 않으며 API/Web과 `platform-config`에만 개별 적용합니다.

## 접근

관리 UI는 기본적으로 외부 Ingress에 노출하지 않습니다.

```bash
make port-forward
```

Ingress를 활성화하기 전 TLS, 인증, 허용 host와 NetworkPolicy를 결정합니다.

## 버전 업그레이드

1. chart/app 릴리스 노트를 읽습니다.
2. dev에서 `helmfile deps`로 lock을 갱신합니다.
3. `helmfile diff` 결과를 검토합니다.
4. PostgreSQL, MinIO, K3s datastore 외부 백업을 확인합니다.
5. dev 배포 및 workflow smoke test를 수행합니다.
6. 동일 chart version/image digest를 prod에 승격합니다.

DB migration이 포함된 release는 Helm rollback만으로 안전하게 복구된다고 가정하지 않습니다.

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
make destroy ENV=dev
```

Helm release 삭제 후에도 PVC는 남을 수 있습니다. PVC와 백업 삭제는 별도 승인 작업으로 취급합니다.
