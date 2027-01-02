# CI/CD

## GitHub Actions

| 변경 | 검증과 결과 |
|---|---|
| 문서 | [문서 검사](../../scripts/check_docs.py)에서 링크와 파일명 점검 |
| 서비스 템플릿 | [템플릿 검사](../../.github/workflows/service-template.yaml)에서 생성과 이미지 빌드 확인 |
| 설치기 | [Foundation](../../.github/workflows/foundation.yaml) 검사 |
| 포털 | [이미지 발행](../../.github/workflows/portal-images.yaml)에서 변경된 구성요소 검증과 이미지 빌드 |

소스 저장소의 main에 반영한 뒤 구성요소별 이미지 발행 결과를 확인합니다. [포털 배포](../operations/포털-배포.md)에서 지정한 태그를 GitOps main에 반영합니다. GitLab을 사용하는 사이트는 [CI 정의](../../.gitlab-ci.yml)와 [GitLab 설정](../../foundation/gitlab/README.md)을 함께 확인합니다.

## 이미지 검증과 발행

GitHub PR에서는 포털 또는 워크스페이스의 해당 워크플로가 발행 없이 빌드를 검증합니다. GitLab MR에서는 `PORTAL_BUILDKIT_IMAGE`를 사용할 수 있으면 포털 두 이미지를 추가로 빌드합니다. 발행은 main에서만 진행합니다. 포털 빌드 중 백엔드 앱 로딩과 프론트엔드 정적 파일 및 Nginx 설정을 검사합니다.

워크스페이스 발행 작업은 격리된 Docker 데몬에서 한 번 빌드하고 이미지 ID로 테스트합니다. 발행 직전 태그가 가리키는 ID가 달라지면 중단합니다. GitLab에서는 이 작업에 Docker CLI와 전용 데몬에 접근할 수 있는 `WORKSPACE_BUILDER_IMAGE`가 필요합니다. 발행 후 로그에서 Registry digest를 확인합니다.

## 이미지 발행 위치

경로는 소문자로 쓰고 호스트 다음에 저장소 경로를 넣습니다. 단일 이름 호스트는 `localhost`를 제외하고 포트가 필요합니다. 예를 들어 `registry:5050/team/platform`은 유효합니다. 포트 범위는 1~65535입니다. [설치기와 CI의 규칙](../../foundation/installer/local/registry.ere)과 [테스트 사례](../../tests/ci/registry-cases.txt)를 수정하면 GitOps의 동일한 규칙과 사례도 함께 갱신합니다.

포털과 Python 워크스페이스는 [공통 스크립트](../../scripts/ci/resolve-registry.sh)로 발행 경로를 결정합니다. Git 공급자는 소스 위치를 결정합니다. Runner가 읽을 수 있는 CI 변수 `PORTAL_IMAGES`로 발행 경로를 지정합니다. 설치기에서는 CI 변수를 변경하지 않습니다.

| CI | PORTAL_IMAGES 생략 시 | 인증 |
|---|---|---|
| GitHub Actions | `ghcr.io/<owner>/<repo>` 소문자 | GHCR은 GITHUB_TOKEN 사용 |
| GitLab CI | `CI_REGISTRY_IMAGE` | CI_REGISTRY와 같은 호스트에서 CI_REGISTRY_USER와 CI_REGISTRY_PASSWORD 사용 |

1. 별도 Registry를 쓰면 `PORTAL_IMAGES`에 `registry.example.org:5050/team/platform`처럼 호스트와 경로를 입력합니다. 프로토콜, 끝 슬래시, 태그는 생략합니다. [GitHub Actions](https://docs.github.com/en/actions/tutorials/publish-packages/publish-docker-images)에서는 저장소 변수, GitLab에서는 프로젝트 변수로 등록합니다.
2. 별도 호스트에는 해당 경로에만 쓰기 권한이 있는 `PUBLISH_USER`와 `PUBLISH_PASSWORD`를 GitHub Secrets 또는 GitLab 보호 변수로 등록합니다. GitLab에서는 비밀번호를 마스킹하고 main을 보호합니다. GitHub에서 GHCR을 선택하면 해당 패키지에 저장소의 쓰기 권한을 부여합니다.
3. GitOps의 `config/delivery.yaml`에서 `portalImages`를 동일한 경로로 맞춥니다. 포털 두 이미지와 `workspace-python-cpu`는 같은 경로에 발행합니다. [포털 배포](../operations/포털-배포.md) 시 포털은 SHA 태그를, 편집기는 승인한 digest를 각각 반영합니다. 기존 편집기 고정값과 읽기 전용 pull Secret은 자동으로 바뀌지 않습니다.
4. Registry를 바꾸기 전 `bash tests/ci/test-registry.sh`로 경로 선택을 점검합니다. 실제 권한은 격리한 프로젝트에서 발행과 노드 pull로 확인합니다. 변수만 변경하면 CI가 자동 실행되지 않습니다.

## FastAPI 서비스의 GitLab CI

서비스 저장소는 [FastAPI 시작 안내](../../templates/fastapi/README.md#gitlab-setup)를 따른다. 그룹의 `SERVICE_KANIKO_IMAGE`에는 조직에서 검증한 유지보수 중인 Kaniko 포크의 셸 포함 이미지 digest를 지정한다. 기본 브랜치 보호와 Runner 신뢰 경계를 확인한다. 포털의 GitOps 쓰기 토큰과 클러스터 인증 정보는 서비스 CI에 전달하지 않는다.

사내 GitLab은 워크스페이스에서 DNS와 해당 HTTPS 포트로 접근할 수 있어야 한다. K3s 노드의 Registry 신뢰 설정과 IDE의 Git 인증서는 각각 확인한다. 프로젝트의 Registry 읽기 설정에는 해당 저장소 경로와 읽기 전용 자격 증명을 사용한다. GitLab과 Registry의 호스트나 포트가 다르면 관리자 관리 프로필에서 토큰 발급 URL을 실제 GitLab의 `/jwt/auth` 주소와 맞춘다.

## GitLab Runner와 CI 이미지

GitHub와 GitLab에서 포털 프론트엔드는 `npm run check`로 린트, 단위 테스트, 미사용 코드와 중복 검사, 타입 검사와 빌드를 실행한 뒤 Playwright로 화면을 검증한다. 서비스 생성 도구, 태그 스크립트, 템플릿이나 관련 테스트를 변경하면 두 CI 모두 저장소 루트에서 `bash tests/service/check.sh`로 릴리스 태그와 저장소 생성을 검증한다. GitHub에서는 추가로 FastAPI 이미지를 빌드하고 테스트한다.

신뢰할 수 있는 Runner에 Docker 또는 Kubernetes executor를 설정한다. 두 프로젝트에서 태그 없는 작업을 받을 수 있는지 확인한다. 보호된 main의 배포 권한과 외부 기여자의 MR 실행 환경을 분리한다. Rootless BuildKit을 사용하고 Docker 소켓은 공유하지 않는다. [GitLab BuildKit](https://docs.gitlab.com/ci/docker/using_buildkit/)

GitLab 그룹 또는 각 프로젝트의 Settings → CI/CD → Variables에서 아래 변수를 설정한다. CI 이미지에는 검증한 버전이나 digest를 사용한다.

| 변수 | 적용 범위 | 값 |
|---|---|---|
| GITOPS_TOOLS_IMAGE | 두 프로젝트 | Git, Bash, tar, Python 3.12, PyYAML, uv, kubectl, Helm, OpenSSL이 포함된 이미지 |
| PORTAL_NODE_IMAGE | ai-platform | Node.js 22, npm, Bash를 포함한 Playwright 지원 이미지. 기본 작업은 Chromium과 시스템 패키지를 설치한다. 설치가 제한된 환경은 이미지에 Chromium과 라이브러리를 포함하고 PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH에 실행 파일 경로를 설정한다. |
| PORTAL_POSTGRES_IMAGE | ai-platform | 테스트용 PostgreSQL 17 이미지 |
| PORTAL_KANIKO_IMAGE | ai-platform | 선택 사항. 보호된 main 전용 [Kaniko 유지보수 포크](https://github.com/osscontainertools/kaniko)의 debug 이미지 전체 경로와 digest. 설정하면 BuildKit 대신 사용하고 삭제하면 기본값으로 돌아간다. |
| PORTAL_BUILDKIT_IMAGE | ai-platform | buildctl-daemonless.sh를 제공하는 rootless BuildKit 이미지 |

소스 저장소 루트에서 도구 이미지를 만든다. 먼저 GITOPS_TOOLS_IMAGE에 발행할 이미지 주소를 지정하고 Registry에 로그인한다. kubectl과 Helm은 Runner와 같은 아키텍처로 준비한다.

```bash
tool_context=$(mktemp -d)
install -m 0755 "$(command -v kubectl)" "$tool_context/kubectl"
install -m 0755 "$(command -v helm)" "$tool_context/helm"
cp scripts/ci/Dockerfile "$tool_context/Dockerfile"
docker build -t "${GITOPS_TOOLS_IMAGE:?}" "$tool_context" &&
docker push "$GITOPS_TOOLS_IMAGE"
```

두 프로젝트의 Runner에 도구 이미지 pull 권한을 부여하고 `GITOPS_TOOLS_IMAGE`에 새 digest를 등록합니다. GitLab에서 편집기 발행은 `WORKSPACE_BUILDER_IMAGE`가 설정된 경우에만 실행합니다.

## 폐쇄망 준비와 검증

| 대상 | 반입 또는 내부 미러 준비 | 확인 방법 |
|---|---|---|
| 설치 노드 | 아키텍처와 버전이 일치하는 K3s 실행 파일, 설치 스크립트, air-gap 이미지, Helm 차트, 서비스 이미지와 사설 CA | [설치 검증](../installation/설치-검증.md)과 `./platform-installer preflight` |
| GitLab 도구 | 위 도구 이미지, Ansible Core와 Python 잠금 파일에 필요한 패키지, 전용 테스트 PostgreSQL | `bash foundation/tests/check.sh`와 `bash scripts/ci/check-backend.sh` 실행. 후자는 격리된 TEST_DATABASE_URL 필요 |
| 프런트엔드 | Node 22, npm 패키지, 잠금 파일에 맞는 Chromium, 공유 라이브러리, 글꼴과 fontconfig | `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH`를 지정한 뒤 `bash scripts/ci/check-frontend.sh` 실행 |
| GitOps | 검증 도구와 배포 버전에 맞는 Airflow 차트 파일 | GitOps에서 `AIRFLOW_CHART`에 로컬 파일 경로를 지정하고 `bash tests/validate.sh` 실행. 생략하면 Airflow 차트 검사는 건너뜁니다. |
| 이미지 빌드 | 빌더, Dockerfile 기본 이미지, Debian 패키지와 Registry 인증서 | 외부 연결이 차단된 Runner에서 포털과 편집기를 각각 빌드하고 테스트 프로젝트에서 pull 확인 |

노드의 오프라인 설치 설정은 Runner의 패키지 저장소나 캐시를 구성하지 않습니다. 외부 연결을 차단한 상태에서 위 검사를 수행하고 누락된 패키지와 잠금 파일의 외부 URL을 확인합니다.
