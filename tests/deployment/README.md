# Deployment tests

Helm template, Kustomize render, Compose render, RBAC, readiness와 upgrade 검증을 둡니다. 정적 검증 진입점은 `make validate`입니다.

로컬 Compose 설정은 Secret이 없는 예제 환경 파일로 렌더링합니다.

```bash
docker compose \
  --env-file deploy/environments/local/compose.env.example \
  -f deploy/compose/compose.yaml \
  config --quiet
```

`test-prefect-schedules.sh`는 로컬 Compose와 K3s deployment가 동일한 cron,
시간대 및 활성화 상태를 사용하는지 검사합니다.

`test-mlflow-hosts.sh`는 workflow와 API가 사용하는 내부 MLflow 주소가 DNS
rebinding 허용 목록에 포트까지 포함되어 있는지 검사합니다.
