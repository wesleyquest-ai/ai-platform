# ADR-0001: Phase 1은 Helmfile을 사용한다

- 상태: Accepted
- 날짜: 2026-09-08

## 결정

단일 K3s 서버의 Phase 1 배포는 Makefile, Kustomize, Helmfile과 Helm을 사용합니다. Flux는 여러 클러스터, 지속적인 drift 복구 또는 배포 권한 분리가 필요해질 때 도입합니다.

## 이유

- 현재 운영 복잡도에 비해 GitOps controller의 추가 운영 비용이 큽니다.
- Helmfile의 environment, release dependency와 diff/apply가 초기 요구사항을 충족합니다.
- chart values와 환경 파일은 향후 Flux 전환에도 대부분 재사용할 수 있습니다.

## 결과

- 배포에는 CI 또는 운영자의 명시적 `helmfile apply`가 필요합니다.
- 클러스터 drift가 자동 복구되지는 않습니다.
- Flux 전환 시 Helmfile release를 HelmRelease로 변환하고 기존 release ownership 인계를 테스트해야 합니다.

