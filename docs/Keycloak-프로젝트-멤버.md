# 포털 프로젝트 역할과 Keycloak 계정

## 권한을 설정하는 위치

| 작업 | 위치 | 반영 시점 |
|---|---|---|
| 사용자 생성·로그인·공통 관리자 | Keycloak → ai-platform → Users / Groups | 관리자 그룹은 다음 로그인 |
| 프로젝트 정의·자원 한도·보관 | 포털 → Projects → Settings, GitOps | Argo CD와 카탈로그 반영 후 |
| 팀원 추가·역할 변경·제거 | 포털 → Projects → 프로젝트 → Members | DB 커밋 후 다음 API 요청 |
| Coder 등 외부 서비스 자체 권한 | 각 서비스 | 서비스별 정책에 따름 |

Keycloak의 /platform-admin은 포털 전체 관리자다. 이 그룹은 Argo CD와 Grafana의 관리자 권한과도 연결되므로 프로젝트 책임자에게는 포털에서 owner를 부여한다. 로그인 후 포털은 검증된 issuer와 subject로 계정을 식별한다. 사용자 이름은 검색 및 표시에 사용한다. 계정 재생성으로 이름과 식별자가 충돌하면 기존 권한을 넘기지 않고 운영자 확인이 필요하다.

## 팀원 등록

1. [Keycloak 관리 콘솔](https://auth-admin.ai-platform.internal/admin/master/console/)에서 ai-platform으로 전환한다. Users → Add user로 계정을 만들고 Credentials에서 초기 비밀번호를 설정한다.
2. 신규 사용자가 포털에 한 번 로그인하면 사용자 정보가 등록된다. 프로젝트가 없어도 로그인할 수 있다.
3. 플랫폼 관리자는 활성 프로젝트의 Members에서 정확한 사용자 이름과 역할을 선택해 추가한다. owner는 developer와 viewer만 관리한다. 역할을 변경하거나 제거할 때는 대상 계정을 다시 확인한다.
4. 대상자가 프로젝트를 다시 조회한다. 프로젝트 권한은 Redis 로그인 세션이 유지된 상태에서도 요청마다 PostgreSQL에서 읽는다. 관리자 그룹의 변경만 기존 로그인 세션 만료 또는 재로그인을 기다린다.

| 역할 | 프로젝트 조회 | Coder 링크 | developer·viewer 관리 | owner 관리 및 프로젝트 설정 |
|---|---|---|---|---|
| viewer | 가능 | 숨김 | 불가 | 불가 |
| developer | 가능 | 표시 | 불가 | 불가 |
| owner | 가능 | 표시 | 가능 | 불가 |
| /platform-admin | 전체 | 표시 | 가능 | 가능 |

링크 표시는 Coder URL이 설정된 경우에만 적용한다. Kubernetes RBAC, Coder 권한 또는 실행 중인 외부 세션을 변경하지 않는다. 프로젝트 보관 후에는 활성 카탈로그에서 제외해 접근을 차단한다. 멤버 행과 감사 이력은 보존하며 프로젝트 ID는 재사용하지 않는다.

## 데이터 저장과 초기 상태

개발 환경에서는 portal-dev/portal-postgres를 사용한다. portal_users에 계정을, project_members에 프로젝트별 역할을, membership_events에 변경 시각·행위자·대상·이전 및 새 역할을 기록한다. 프로젝트 생성·변경·보관 이력은 GitOps 커밋에서 조회한다.

새 DB의 프로젝트 멤버 목록은 비어 있다. Keycloak 프로젝트 그룹은 포털 권한에 영향을 주지 않는다. DB 준비 절차는 GitOps 저장소의 `apps/portal/database/README.md`를 참고한다.
