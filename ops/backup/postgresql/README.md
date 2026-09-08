# PostgreSQL backup

Phase 1 권장안은 주기적인 `pg_dump`와 별도 호스트/오브젝트 스토리지 보관입니다. 동일 K3s 노드의 MinIO만을 유일한 백업 대상으로 사용하지 않습니다.

백업에는 `prefect`, `mlflow` 데이터베이스와 역할 정의가 모두 포함되어야 합니다. chart 업그레이드 및 MLflow/Prefect migration 전에 수동 복구 지점을 추가로 생성합니다.

