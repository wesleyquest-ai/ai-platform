# AI Platform

**[설치·운영 매뉴얼](docs/매뉴얼/README.md)**

| 하려는 일 | 시작하기 |
|---|---|
| 새 서버에 처음 설치 | [서버에 SSH로 접속해 설치](docs/매뉴얼/로컬-설치.md) |
| 설치된 서버 확인 | [상태 확인과 오류 해결](docs/매뉴얼/설치-검증.md) |
| 별도 관리 장비에서 설치 | [원격 설치](docs/매뉴얼/원격-설치.md) |
| 기존 단일 서버 초기화 | [백업과 재구축](docs/매뉴얼/재구축.md) |

이 저장소의 최상위 폴더에서 `./platform-installer --help`로 명령을 확인합니다. 기본값은 현재 서버에서 실행하는 Local입니다.

## 새 FastAPI 서비스 시작

GitHub에 빈 앱 저장소를 만든 뒤 아래 명령으로 별도 로컬 저장소를 준비합니다. 이미 빈 저장소를 클론했다면 그 디렉터리를 지정합니다.

```bash
./scripts/new-service ../my-api
cd ../my-api
```

[로컬 실행부터 첫 배포까지](templates/fastapi/README.md) · GitHub Actions와 GHCR을 사용하는 Linux amd64 서비스용입니다. GitOps 저장소에는 앱 소스가 들어가지 않습니다.

## 저장소 구성

- `ai-platform`에는 [Foundation](foundation/README.md)과 [Portal](portal/README.md) 소스 및 테스트가 있습니다. DataOps, MLOps, LLMOps는 [공용 서비스 설계와 Airflow 로컬 검증](docs/architecture/공용-서비스.md) 단계입니다.
- `gitops`는 Argo CD가 읽는 별도 배포 저장소입니다. ai-platform 아래에 두더라도 변경 사항은 각 저장소에서 따로 관리합니다.

[문서 전체 보기](docs/README.md) · [플랫폼 설계](docs/설계문서.md) · [이름 규칙](docs/architecture/네이밍-규칙.md) · [Ansible 상세 가이드](docs/operations/K3s-상세-구축.md)
