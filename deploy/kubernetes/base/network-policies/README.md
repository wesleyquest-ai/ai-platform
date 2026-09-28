# Network policies

기본 차단 정책은 필요한 통신 목록이 검증된 뒤 활성화합니다. 잘못된 초기 default-deny가 Prefect Job, DNS, MinIO 및 PostgreSQL 연결을 차단하지 않도록 Phase 1 smoke test 이후 적용합니다.

