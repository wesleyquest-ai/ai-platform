# ADR-0003: 기능 Stack과 prod-only K3s

## 상태

승인됨.

## 배경

이 저장소는 MLOps에서 시작했지만 Metadata catalog, search, workflow와
automation을 포함하는 통합 AI Platform으로 확장합니다. 개발·통합 검증에는
Compose를 사용하고, 현재 단일 서버 단계에서 장기 실행 K3s dev/staging/prod
클러스터를 모두 관리하는 비용은 피하려고 합니다.

배포 방식, 환경과 제품 기능은 서로 다른 관심사입니다. `dev`, `prod`,
`mlops`, `metadata`를 하나의 계층으로 취급하면 설정이 중복되고
Metadata-only Compose 같은 조합을 표현하기 어렵습니다.

Metadata는 AI Platform의 최상위 기능 stack입니다. Agent와 MCP는 각각 여러
구현체가 생길 수 있고 Metadata에만 종속되지 않습니다. 개별 구현체의 독립
lifecycle이 확인되기 전까지 고정된 배포 단위로 만들지 않습니다.

## 결정

- 장기 실행 환경은 Compose `local`과 K3s `prod`만 유지합니다.
- Kubernetes 리소스는 `deploy/kubernetes`에 두고 K3s 호스트 설치는
  `infrastructure/k3s`에서 관리합니다.
- 기능을 `core`, `mlops`, `metadata`, `ai-runtime`, `observability` stack으로
  구분합니다.
- `full`은 서비스 정의를 복사하지 않고 활성 stack을 조합한 결과로 정의합니다.
- Compose와 Kubernetes에서 동일한 application image를 사용합니다.
- Prefect는 공유하고 격리가 필요할 때 workload별 Work Pool을 분리합니다.
- Metadata 로직은 capability와 workflow부터 설계합니다. 독립 image, network,
  scaling 또는 보안 lifecycle이 확인된 agent와 MCP server는 각각
  `services/agents/<name>`과 `services/mcp/<name>` 및 개별 release로 분리합니다.
- Metadata upstream release는 공식 지원 버전과 dependency topology를 검증한
  뒤 추가합니다.

## 결과

- 운영 변경에는 immutable image digest, render 검증, `helmfile diff`, 백업,
  smoke test와 GitHub Environment 승인이 필요합니다.
- Metadata 및 GPU stack을 활성화하기 전에 CI에 임시 kind/k3d 설치 테스트를
  추가해야 합니다.
- 향후 staging이 필요하면 chart나 stack을 이동하지 않고
  `deploy/environments` 아래에 환경 설정을 추가할 수 있습니다.
- 단일 노드 운영 클러스터는 HA가 아닙니다.
