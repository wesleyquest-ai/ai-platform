# Deployment tests

Helm template, Kustomize render, Compose render, RBAC, readiness와 upgrade 검증을 둡니다. 정적 검증 진입점은 `make validate`입니다.

로컬 Compose 설정은 Secret이 없는 예제 환경 파일로 렌더링합니다.

```bash
docker compose \
  --env-file deploy/environments/local/compose.env.example \
  -f deploy/compose/stacks/mlops.yaml \
  config --quiet
```

`test-prefect-schedules.sh`는 로컬 Compose와 K3s deployment가 동일한 cron,
시간대 및 활성화 상태를 사용하는지 검사합니다.

`test-platform-layout.sh`는 Compose/Kubernetes 배포 경계, prod-only K3s 환경,
기본 `mlops` stack과 향후 Metadata 관련 stack 설정이 유지되는지 검사합니다.

`test-mlflow-hosts.sh`는 workflow와 API가 사용하는 내부 MLflow 주소가 DNS
rebinding 허용 목록에 포트까지 포함되어 있는지 검사합니다.

`assert-compose-resources.py`는 렌더링된 모든 Compose 서비스가 CPU와 메모리
limit/reservation을 가지는지 검사합니다. Prefect 배포 검증은 Docker와 K3s
workflow 컨테이너의 별도 리소스 설정도 확인합니다.

Compose 렌더링 검증은 NGINX gateway만 호스트 `28080`을 공개하고 다른
서비스는 내부 network에만 남는지도 검사합니다.
