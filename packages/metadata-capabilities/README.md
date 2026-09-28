# Metadata capabilities

Platform API, Prefect Metadata workflow 또는 향후 agent/MCP runtime 역할 중 둘
이상이 공유하는 Metadata 도메인 로직의 경계입니다.

예정된 capability 경계는 다음과 같습니다.

- `enrichment`: 설명, tag, business metadata 보강
- `classification`: 민감도와 도메인 분류
- `legal-mapping`: 법률·규제 요구사항 mapping
- `disclosure`: 공시·보고용 Metadata 도출

코드는 실제 첫 소비자 내부에서 시작합니다. 둘 이상의 소비자가 안정된
interface를 사용할 때만 이 package로 이동합니다. Capability package는 도메인
로직과 계약만 소유하며 배포 manifest, Secret, 환경별 network client 설정과
Prefect schedule은 소유하지 않습니다.
