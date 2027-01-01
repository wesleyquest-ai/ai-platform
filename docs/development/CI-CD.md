# CI/CD

## GitHub Actions

| 변경 | 검증과 결과 |
|---|---|
| 문서 | [문서 검사](../../scripts/check-docs.py)에서 링크와 파일명 점검 |
| 서비스 템플릿 | [템플릿 검사](../../.github/workflows/service-template.yaml)에서 생성과 이미지 빌드 확인 |
| 설치기 | [Foundation](../../.github/workflows/foundation.yaml) 검사 |
| 포털 | [이미지 발행](../../.github/workflows/portal-images.yaml)에서 변경된 구성요소 검증과 이미지 빌드 |

소스 저장소의 main에 반영한 뒤 구성요소별 이미지 발행 결과를 확인합니다. [포털 배포](../operations/포털-배포.md)에서 지정한 태그를 GitOps main에 반영합니다. GitLab을 사용하는 사이트는 [CI 정의](../../.gitlab-ci.yml)와 [GitLab 설정](../../foundation/gitlab/README.md)을 함께 확인합니다.

## GitLab Runner와 CI 이미지

GitHub와 GitLab에서 포털 프론트엔드는 `npm run check`로 린트, 단위 테스트, 미사용 코드와 중복 검사, 타입 검사와 빌드를 실행한 뒤 Playwright로 화면을 검증한다. 서비스 생성 도구, 태그 스크립트, 템플릿이나 관련 테스트를 변경하면 두 CI 모두 저장소 루트에서 `bash tests/service/check.sh`로 릴리스 태그와 저장소 생성을 검증한다. GitHub에서는 추가로 FastAPI 이미지를 빌드하고 테스트한다.

신뢰할 수 있는 Runner에 Docker 또는 Kubernetes executor를 설정한다. 두 프로젝트에서 태그 없는 작업을 받을 수 있는지 확인한다. 보호된 main의 배포 권한과 외부 기여자의 MR 실행 환경을 분리한다. Rootless BuildKit을 사용하고 Docker 소켓은 공유하지 않는다. [GitLab BuildKit](https://docs.gitlab.com/ci/docker/using_buildkit/)

GitLab 그룹 또는 각 프로젝트의 Settings → CI/CD → Variables에서 아래 변수를 설정한다. CI 이미지에는 검증한 버전이나 digest를 사용한다.

| 변수 | 적용 범위 | 값 |
|---|---|---|
| GITOPS_TOOLS_IMAGE | 두 프로젝트 | Git, Bash, tar, Python 3.12, PyYAML, uv, kubectl이 포함된 이미지 |
| PORTAL_NODE_IMAGE | ai-platform | Node.js 22, npm, Bash를 포함한 Playwright 지원 이미지. 기본 작업은 Chromium과 시스템 패키지를 설치한다. 설치가 제한된 환경은 이미지에 Chromium과 라이브러리를 포함하고 PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH에 실행 파일 경로를 설정한다. |
| PORTAL_POSTGRES_IMAGE | ai-platform | 테스트용 PostgreSQL 17 이미지 |
| PORTAL_KANIKO_IMAGE | ai-platform | 선택 사항. 보호된 main 전용 [Kaniko 유지보수 포크](https://github.com/osscontainertools/kaniko)의 debug 이미지 전체 경로와 digest. 설정하면 BuildKit 대신 사용하고 삭제하면 기본값으로 돌아간다. |
| PORTAL_BUILDKIT_IMAGE | ai-platform | buildctl-daemonless.sh를 제공하는 rootless BuildKit 이미지 |

소스 저장소 루트에서 도구 이미지를 만든다. 먼저 GITOPS_TOOLS_IMAGE에 발행할 이미지 주소를 지정하고 Registry에 로그인한다. kubectl은 Runner와 같은 아키텍처로 준비한다.

```bash
tool_context=$(mktemp -d)
install -m 0755 "$(command -v kubectl)" "$tool_context/kubectl"
cp scripts/ci/Dockerfile "$tool_context/Dockerfile"
docker build -t "${GITOPS_TOOLS_IMAGE:?}" "$tool_context" &&
docker push "$GITOPS_TOOLS_IMAGE"
```

내부 Registry에 도구 이미지를 보관하면 두 프로젝트의 Runner 모두 pull 권한이 필요하다. 완전 폐쇄망에서는 기본 이미지, Debian 패키지, npm·Python 패키지와 잠금 파일의 URL, Helm 차트, 플랫폼 서비스 이미지도 별도로 반입하거나 내부 미러에 연결한다. 현 구성만으로 오프라인 설치가 완료되지는 않는다.
