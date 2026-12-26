# 포털의 GitLab 전환과 자동 배포

현재 기본값은 GitHub와 GHCR이다. GitLab으로 이전할 때 두 저장소의 이력과 기본 브랜치 `main`을 유지한다. 한 번에 한쪽만 배포 원본으로 사용한다. CI 변수 `PORTAL_AUTO_DEPLOY`가 문자열 `true`일 때만 이미지 태그를 자동 반영한다. 이 설정은 포털의 프로젝트 변경 권한과 별개다.

## 검증한 범위 (2026-12-17)

| 경로 | 확인한 결과 |
|---|---|
| GitHub Actions → GHCR → GitHub GitOps | 프론트엔드만 빌드해 `d8382b1`로 갱신했다. GitOps `920266d`가 동기화됐고 기존 백엔드 태그는 유지됐다. |
| GitLab CI → GitLab Registry → GitLab GitOps | 사설 CA 신뢰 설정 후 파이프라인 6에서 두 이미지 `3c94095d`를 게시하고 GitOps `e321dcd5`에 자동 반영했다. |

GitLab에서는 [별도 테스트 포털](../../foundation/gitlab/검증.md)을 해당 GitOps 커밋에 고정했다. Argo CD의 Synced 및 Healthy, 두 Pod의 Ready, 프론트엔드 HTML과 API 상태 응답을 확인했다. 정리 후 기존 GitHub 포털 리비전도 유지됐다. 실행 중인 GitLab Application의 후속 커밋 추적, 실제 DB·SSO 전환, 완전 폐쇄망과 다중 노드 장애 복구는 별도 검증 대상이다.

## 1. 원본과 전환 대상을 준비한다

- GitHub 환경에서 새 포털 버전을 먼저 배포하고 조회와 쓰기가 정상인지 확인한다. 전환 시점에는 프로젝트 변경과 배포를 잠시 중단한다. 진행 중인 삭제와 Activity를 확인한다. 원본 GitOps main의 SHA, 이미지 주소와 태그, Argo CD 설정을 기록하고 포털 DB를 백업한다.
- GitLab에 같은 그룹의 비공개 프로젝트 두 개를 빈 상태로 만든다. 기존 사용자와 봇의 접근 권한, 보호 브랜치, 승인 정책을 검토한다. GitHub의 비밀값이나 Actions 설정이 자동으로 이전되지 않는다.
- Runner와 Registry를 먼저 준비한다. 개발 PC, Runner, 빌드 컨테이너, Argo CD, 포털 Pod에서 GitLab의 DNS 이름과 HTTPS 인증서 체인을 확인한다. 포털은 `SSL_CERT_FILE`을 Git HTTPS에도 사용하므로 GitLab CA와 Keycloak CA를 모두 신뢰해야 한다. 모든 K3s 서버와 에이전트에서 Registry DNS, 포트, CA 신뢰를 확인한다. [K3s 사설 Registry](https://docs.k3s.io/installation/private-registry)
- 내부 CA를 사용하는 경우 인증서 검증을 끄지 않는다. BuildKit 데몬의 Registry CA와 Runner가 작업 이미지를 받는 데 사용하는 CA도 각각 설정한다.
- GitLab 서버, 데이터, 인증서, Registry 운영은 [Foundation GitLab](../../foundation/gitlab/README.md)을 참고한다.

## 2. Runner와 CI 이미지

신뢰할 수 있는 Runner에 Docker 또는 Kubernetes executor를 설정한다. 두 프로젝트에서 태그 없는 작업을 받을 수 있는지 확인한다. 보호된 main의 배포 권한과 외부 기여자의 MR 실행 환경을 분리한다. Rootless BuildKit을 사용하고 Docker 소켓은 공유하지 않는다. [GitLab BuildKit](https://docs.gitlab.com/ci/docker/using_buildkit/)

GitLab 그룹 또는 각 프로젝트의 Settings → CI/CD → Variables에서 아래 변수를 설정한다. CI 이미지에는 검증한 버전이나 digest를 사용한다.

| 변수 | 적용 범위 | 값 |
|---|---|---|
| GITOPS_TOOLS_IMAGE | 두 프로젝트 | Git, Bash, Python 3.12, PyYAML, uv, kubectl이 포함된 이미지 |
| PORTAL_NODE_IMAGE | ai-platform | Node.js 22와 npm을 포함한 Playwright 지원 이미지. 기본 작업은 Chromium과 시스템 패키지를 설치한다. 설치가 제한된 환경은 이미지에 Chromium과 라이브러리를 포함하고 PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH에 실행 파일 경로를 설정한다. |
| PORTAL_POSTGRES_IMAGE | ai-platform | 테스트용 PostgreSQL 17 이미지 |
| PORTAL_KANIKO_IMAGE | ai-platform | 선택 사항. 보호된 main 전용 [Kaniko 유지보수 포크](https://github.com/osscontainertools/kaniko)의 debug 이미지 전체 경로와 digest. 설정하면 BuildKit 대신 사용하고 삭제하면 기본값으로 돌아간다. |
| PORTAL_BUILDKIT_IMAGE | ai-platform | buildctl-daemonless.sh를 제공하는 rootless BuildKit 이미지 |
| GITOPS_URL | ai-platform | 인증 정보 없이 .git으로 끝나는 GitLab GitOps HTTPS 주소 |
| PORTAL_AUTO_DEPLOY | ai-platform | 최초에는 false, 수동 배포 검증 후 true |

소스 저장소 루트에서 도구 이미지를 만든다. 먼저 GITOPS_TOOLS_IMAGE에 발행할 이미지 주소를 지정하고 Registry에 로그인한다. kubectl은 Runner와 같은 아키텍처로 준비한다.

```bash
tool_context=$(mktemp -d)
install -m 0755 "$(command -v kubectl)" "$tool_context/kubectl"
cp scripts/ci/Dockerfile "$tool_context/Dockerfile"
docker build -t "${GITOPS_TOOLS_IMAGE:?}" "$tool_context" &&
docker push "$GITOPS_TOOLS_IMAGE"
```

내부 Registry에 도구 이미지를 보관하면 두 프로젝트의 Runner 모두 pull 권한이 필요하다. 완전 폐쇄망에서는 기본 이미지, Debian 패키지, npm·Python 패키지와 잠금 파일의 URL, Helm 차트, 플랫폼 서비스 이미지도 별도로 반입하거나 내부 미러에 연결한다. 현 구성만으로 오프라인 설치가 완료되지는 않는다.

## 3. 저장소를 복제하고 이미지를 발행한다

각 저장소의 로컬 main이 커밋과 원격 동기화를 마친 상태에서 실행한다. SOURCE_URL과 GITOPS_URL에 각각 대상 URL을 지정한다. 기존 origin은 복구를 위해 유지한다.

```bash
git remote add gitlab "${SOURCE_URL:?}"
git push gitlab main --tags
git -C gitops remote add gitlab "${GITOPS_URL:?}"
git -C gitops push gitlab main --tags
```

필요한 다른 브랜치도 개별 이전한다. GitLab의 Build → Pipelines에서 main으로 새 파이프라인을 실행해 frontend와 backend가 모두 성공했는지 확인한다. GitLab Registry의 `$CI_REGISTRY_IMAGE/portal-frontend`와 `portal-backend`에 전체 소스 SHA 태그가 존재해야 한다. 첫 배포에서는 두 이미지의 SHA를 직접 확인한다.

## 4. GitOps 연결을 변경한다

1. 원본에 새 커밋이 생기지 않았는지 확인한다. GitLab용 별도 작업 복사본에서 GitOps README의 전환 절차에 따라 delivery.yaml을 바꾸고 생성기와 검증을 실행한다. 기존 태그가 새 Registry에 없으면 두 newTag를 실제 발행된 SHA로 갱신한다.
2. Argo CD에 GitLab 읽기 자격 증명과 CA를 등록한다. K3s에는 별도의 Registry pull Secret과 포털 쓰기 Secret을 준비한다. GitHub 토큰을 GitLab 호스트로 보내지 않는다.
3. GitLab의 GitOps main에 변경을 반영한 뒤 해당 복사본에서 루트 Application과 AppProject를 반영한다. 자동 prune 대상인 프로젝트 목록과 네임스페이스에 의도하지 않은 삭제가 없는지 먼저 확인한다.
4. 포털에서 임시 프로젝트를 생성하고 할당량 변경, Activity의 커밋 링크, Argo CD 동기화, 삭제 단계와 자원 반환을 확인한다. 쓰기 작업은 GitLab main에만 나타나야 한다. 전환 전에 생성된 Activity 링크는 동일한 Git 이력이 이전된 경우에 유효하다.

## 5. 자동 배포를 활성화한다

사설 CA를 사용하면 Runner에 GitLab 서버의 CA 인증서를 등록한다. `deploy-portal`은 Runner가 제공하는 `CI_SERVER_TLS_CA_FILE`을 Git의 `GIT_SSL_CAINFO`로 지정해 같은 GitLab 서버의 GitOps 저장소를 복제하고 변경 사항을 푸시한다. `certificate signer not trusted` 오류가 나면 [Runner 인증서 설정](https://docs.gitlab.com/runner/configuration/tls-self-signed/)과 인증서 체인을 확인한다.

GitLab 19.1 이상에서 gitops 프로젝트의 Settings → CI/CD → Job token permissions에서 Git Push와 허용 목록 프로젝트의 교차 Push를 활성화한다. ai-platform만 허용하고 Repositories 읽기·쓰기를 지정한다. 파이프라인 실행자도 대상 프로젝트의 Developer 이상 역할과 main Push 권한이 필요하다. 보호 규칙이 금지하면 자동 배포를 끄고 MR을 사용한다. [GitLab Job Token](https://docs.gitlab.com/ci/jobs/ci_job_token/)

GitHub 환경을 계속 사용할 경우 ai-platform 저장소의 Actions 변수로 GITOPS_URL, PORTAL_AUTO_DEPLOY를 설정한다. GitOps 전용 Contents 쓰기 권한을 가진 GITOPS_IMAGE_TOKEN을 Actions Secret에 등록한다. 기존 포털 프로젝트 변경 토큰과 분리한다. 기본 이미지 경로는 ghcr.io/소유자/저장소이며 소문자 경로가 다르면 PORTAL_IMAGES로 지정한다. GitHub App 설치 토큰 자동 발급은 포함하지 않는다.

두 환경 모두 선택된 컴포넌트가 모두 성공하면 scripts/ci/update-portal.py가 개발 overlay의 해당 태그만 한 커밋으로 갱신한다. GitLab Job Token으로 Push하면 대상 CI가 시작되지 않으므로 변경 전후 YAML과 Kustomize 결과를 Push 전에 확인한다. GitOps 저장소 전체 검증이 필요하면 별도로 파이프라인을 실행한다. 이전 SHA가 소스 이력에 없거나 더 최신 코드가 있으면 갱신을 중단한다. 다른 GitOps 커밋과 충돌하면 최신 main에서 최대 3회 시도한다.

## 6. 복구

자동 배포를 끈 후 이미지 문제만 있으면 GitOps의 이미지 변경 커밋을 revert한다. 저장소를 되돌릴 때는 먼저 프로젝트 쓰기를 멈추고 새 GitLab 프로젝트 변경분을 기존 저장소와 대조한다. 삭제될 리소스가 없음을 확인한 다음 기존 주소와 Secret 참조를 복구하고 루트 Application을 다시 반영한다. 기존 Registry와 자격 증명은 전환 검증이 끝난 뒤 폐기한다.
