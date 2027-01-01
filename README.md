# AI Platform

프로젝트 구성원이 개발 환경을 만들고 파이프라인을 실행하며 서비스를 운영 환경까지 배포하는 Kubernetes 기반 플랫폼입니다. 관리자는 포털에서 프로젝트별 권한, 자원 한도와 서비스 상태를 관리합니다.

**[사용자 가이드](docs/user-guide/README.md) · [설치](docs/installation/README.md) · [운영](docs/operations/README.md) · [개발](docs/development/README.md) · [전체 문서](docs/README.md)**

## 주요 기능

- 프로젝트별 개발·운영 환경과 접근 권한 관리
- 개인 워크스페이스, 프로젝트 공유 스토리지, 개발 서버 미리보기
- Airflow 파이프라인 실행과 작업 로그 조회
- 서비스 등록, 이미지 선택, 운영 승격과 배포 상태 확인
- 인프라 사용량, 변경 이력과 감사 로그 조회

## 시스템 아키텍처

```mermaid
flowchart LR
  U[사용자] --> UI[포털]
  UI --> API[FastAPI]
  API --> ID[Keycloak]
  API --> DB[(PostgreSQL)]
  API --> R[(Redis)]
  API --> G[GitOps 저장소]
  G --> A[Argo CD]
  A --> K[Kubernetes]
  API --> K
  API --> P[Prometheus]
  API --> F[Airflow]
```

[설계문서](docs/설계문서.md)에서 데이터의 저장 위치와 서비스별 책임을 확인할 수 있습니다.

## 기술 스택

| 영역 | 구성 |
|---|---|
| 설치와 배포 | Ansible, K3s, Helm, Kustomize, Argo CD |
| 포털 | React, TypeScript, FastAPI |
| 인증과 데이터 | Keycloak, PostgreSQL, CloudNativePG, Redis |
| 관측과 실행 | Prometheus, Grafana, Apache Airflow |

## 빠른 시작

이미 포털이 있다면 [첫 로그인](docs/user-guide/포털.md)부터 시작합니다.
신규 설치는 저장소 루트에서 `./platform-installer --help`로 명령을 확인한 후 [설치 경로](docs/installation/README.md)를 선택합니다.

새 FastAPI 서비스는 비어 있는 별도 경로에 생성합니다.

```bash
./scripts/new-service ../my-api
cd ../my-api
```

이후 [로컬 실행과 첫 배포](templates/fastapi/README.md)를 따릅니다.

## 저장소 구성

| 경로 | 담당 범위 |
|---|---|
| [foundation](foundation/README.md) | 노드 준비와 설치 도구 |
| [portal](portal/README.md) | 프론트엔드, 백엔드와 로컬 실행 |
| [scripts](scripts/) · [templates](templates/) | 서비스 생성, CI와 이미지 배포 지원 |
| [tests](tests/) | 서비스와 워크스페이스 검증 |
| [gitops](https://github.com/wesleyquest-ai/gitops) | 별도 저장소에서 클러스터 설정과 배포 대상 관리 |
