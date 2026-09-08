# ADR-0002: Phase 1 상태 저장 서비스는 단일 노드에서 운영한다

- 상태: Accepted with constraints
- 날짜: 2026-09-08

## 결정

PostgreSQL과 MinIO는 K3s의 `local-path` PVC를 사용해 단일 노드에 배포합니다. 이는 개발 및 초기 운영 구성이며 HA로 간주하지 않습니다.

## 제약

- PostgreSQL은 Prefect와 MLflow가 인스턴스를 공유하되 DB/user를 분리합니다.
- MinIO는 standalone으로 실행하고 bucket을 용도별로 분리합니다.
- 모든 중요 데이터는 K3s 노드 외부에 백업합니다.
- 복구 리허설 없이 production-ready로 선언하지 않습니다.

## 재검토 조건

- 허용 가능한 장애 시간이 짧아짐
- 두 번째 K3s server 또는 storage node 도입
- artifact/data 용량 급증
- 팀 또는 tenant별 격리 필요

조건이 충족되면 PostgreSQL HA/외부 DB, 공식 MinIO Operator/Tenant 또는 외부 S3, 분산 CSI를 비교합니다.

