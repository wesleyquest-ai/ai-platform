# AI Platform 포털

[사용자 가이드](../docs/user-guide/README.md) · [설계](../docs/architecture/포털.md) · [로컬 실행](../docs/development/포털-개발.md) · [운영 배포](../docs/operations/포털-배포.md)

| 경로 | 역할 |
|---|---|
| [frontend](frontend/README.md) | 화면, 경로, API 클라이언트와 브라우저 테스트 |
| [backend](backend/README.md) | 인증, 권한 검사, 프로젝트 및 서비스 작업 |
| [dev/keycloak](dev/keycloak/) | 로컬 통합 로그인 환경 |

## 컨테이너 실행

`portal/`에서 [Compose 설정](compose.yaml)을 확인하고 `docker compose up -d --build`로 시작합니다.
`docker compose ps`에 표시된 프론트엔드 포트를 사용합니다. 종료할 때는 같은 경로에서 `docker compose down`을 실행합니다.

인증과 프로젝트 변경은 분리된 개발용 Keycloak, PostgreSQL과 GitOps 환경에서 확인합니다. 운영 계정이나 쓰기 토큰을 로컬 데모에 넣지 않습니다.
