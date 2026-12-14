# AI PLATFORM

## foundation
- Ansible을 활용하여 서버 내 k3s 환경 구축

## gitops
- 배포 설정

## 저장소 구조

- `ai-platform`은 Foundation, DataOps, MLOps, LLMOps, Portal의 소스 코드와 테스트를 관리합니다.
- 별도 `gitops` 저장소는 Argo CD 초기 구성과 클러스터별 Kubernetes 배포 설정을 관리합니다. Dev Container에서 `/workspace/gitops` 경로를 쓰는 경우에도 Git 변경은 `gitops` 저장소에서 관리합니다.

처음 설치할 때는 [Ansible 초기 구축 가이드](foundation/initial-setup.md)를 따르세요. K3s 실행 방법은 [Foundation README](foundation/README.md)를, 저장소 구성과 배포 순서는 [플랫폼 설계 문서](docs/설계문서.md)를 참고하세요.
