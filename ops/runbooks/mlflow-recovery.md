# MLflow 복구

1. PostgreSQL `mlflow` 데이터베이스가 정상인지 확인합니다.
2. MinIO `mlflow-artifacts` bucket과 자격증명을 확인합니다.
3. MLflow Pod 로그에서 database migration 또는 S3 오류를 확인합니다.
4. 업그레이드 직후 문제라면 자동 rollback보다 DB/schema 상태를 먼저 확인합니다.
5. 복구된 DB와 artifact가 동일 시점에 가까운지 검증합니다.

