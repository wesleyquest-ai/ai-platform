# 포털 백엔드

[로컬 실행](../../docs/development/포털-개발.md) · [인증과 권한](../../docs/architecture/인증과-권한.md) · [서비스 배포 설계](../../docs/architecture/서비스-배포.md)

## 요청 처리

- [FastAPI 진입점](app/main.py)은 `/api/v1` 경로에 공개 API와 인증이 필요한 API를 구분해 등록합니다.
- [인증](app/core/auth.py)은 로그인한 사용자를 확인하고 프로젝트 접근 범위를 결정합니다.
- [DB 모듈](app/db/)은 사용자와 프로젝트 권한을 관리합니다. 마이그레이션은 기동 시 동일한 트랜잭션 잠금 아래 순서대로 실행합니다.
- [서비스 계층](app/services/)은 GitOps 반영과 실제 클러스터 상태를 구분합니다. 외부 작업 결과가 불확실하면 작업 ID와 커밋부터 확인합니다.

## 설정

설정 항목과 기본값은 [앱 설정](app/core/config.py)을 기준으로 합니다. 개발 환경에서도 인증 정보는 저장소에 기록하지 않습니다.

| 영역 | 확인 항목 |
|---|---|
| Kubernetes | `PORTAL_KUBERNETES_MODE`와 프로젝트 목록 `PORTAL_PROJECTS_FILE` |
| 계정 | `PORTAL_OIDC_ISSUER`, `PORTAL_OIDC_CLIENT_ID`, `PORTAL_ORIGIN` |
| DB와 세션 | `PORTAL_DATABASE_URL`과 `PORTAL_SESSION_REDIS_URL` |
| 배포 | `PORTAL_GITOPS_PROVIDER`와 `PORTAL_GITOPS_REPOSITORY` |
| 관측 | `PORTAL_PROMETHEUS_URL`과 인증서 신뢰 설정 |
| 외부 링크 | `PORTAL_SERVICE_URLS`에 사용자가 접근할 수 있는 주소만 지정 |

## 테스트

`portal/backend`에서 실행합니다. `TEST_DATABASE_URL`은 테이블과 데이터를 생성해도 되는 테스트 전용 PostgreSQL을 사용합니다. 미설정 시 DB 통합 테스트 일부가 생략됩니다.

```bash
uv sync --locked
uv run ruff check .
uv run ruff format --check .
uv run pytest
```

권한 변경은 [구성원 검사](tests/test_membership.py)와 [관리자 기능 검사](tests/test_management.py)를 함께 실행합니다. 배포 후에는 [운영 점검](../../docs/operations/포털-배포.md)을 따릅니다.
