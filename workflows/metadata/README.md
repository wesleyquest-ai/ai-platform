# Metadata workflows

Metadata workflow도 MLOps workflow와 동일한 image 계약을 따릅니다.

- Compose Docker Work Pool: `prefect.compose.yaml`
- 운영 Kubernetes Work Pool: `prefect.yaml`
- 두 환경에서 동일한 immutable application image 사용

예정된 flow 경계는 OpenMetadata ingestion, 변경 asset 감지, 자동 분석,
enrichment/classification과 OpenMetadata update입니다. Metadata capability와
OpenMetadata API 계약을 구현하고 검증하기 전에는 deployment를 등록하지
않습니다.
