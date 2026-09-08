# MinIO backup

단일 노드 MinIO는 노드 또는 디스크 장애에 대한 복제본이 아닙니다. `mlflow-artifacts`, `datasets`, `models`, `checkpoints` 등 중요 bucket을 별도 S3 호환 스토리지나 다른 서버로 복제합니다.

