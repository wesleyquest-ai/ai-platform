# 첫 CPU 개발환경

## 범위와 권한

첫 대상은 개발 프로젝트 project-a와 amd64 노드다. GitOps 저장소의 `clusters/onprem/coder/registration.yaml`은 기존 클러스터 루트에 자동 등록하지 않는다. [설치 절차](../../gitops/platform/workspace/coder/README.md)에 따라 백업과 접근 권한을 검토한 뒤 명시적으로 등록한다. 별도 체크아웃에서는 GitOps 저장소의 `platform/workspace/coder/README.md`를 참조한다.

포털 Development 탭에서 Developer와 Owner 등 권한이 있는 사용자에게만 Coder 링크를 노출한다. 사용자는 Keycloak으로 Coder에 로그인한다. 자동 가입을 막고 관리자가 동일한 검증된 이메일을 가진 프로젝트 구성원을 Coder에 별도로 등록한다. 포털의 역할 변경이 Coder 계정에 자동 반영되지 않는다. 퇴사나 프로젝트 이탈 시 Coder 접근과 실행 중인 Workspace도 별도로 회수한다.

생성, 시작, 중지, 웹 IDE, 삭제는 Coder에서 처리한다. 포털은 관리자 API 토큰을 보유하지 않는다. 템플릿 편집자는 프로젝트의 Deployment, Secret, PVC를 변경할 수 있으므로 플랫폼 관리자로 제한한다. 한 프로젝트에만 연결된 파일럿이다. 다른 팀을 추가하기 전 Coder 템플릿 사용 권한과 프로젝트 멤버십을 동기화하거나 별도 인스턴스로 격리한다. 프로젝트별 링크만으로 격리를 보장할 수 없다.

## CPU 이미지

이미지에는 Python 3.12, Git, code-server가 포함된다. 루트 권한, Docker 소켓, Kubernetes API 토큰을 사용자 Pod에 제공하지 않는다. 소스 저장소 루트에서 쓰기 권한이 있는 레지스트리의 태그 포함 이미지 주소를 입력한다.

```bash
read -rp 'CPU 이미지 주소와 태그: ' cpu_image
docker build --platform linux/amd64 -t "$cpu_image" foundation/workspace/python-cpu
docker push "$cpu_image"
docker image inspect "$cpu_image" --format '{{json .RepoDigests}}'
```

출력 중 올바른 저장소의 `이름@sha256:...`을 템플릿에 사용한다. 비공개 이미지는 프로젝트에 읽기 전용 pull Secret을 준비한다. 향후 노드도 같은 레지스트리에 접근하고 인증서를 신뢰해야 한다.

## 실행과 보존

Coder 서버와 전용 PostgreSQL은 coder 네임스페이스에 배치한다. Terraform 템플릿은 관리자가 지정한 프로젝트에 Workspace UUID별 Deployment와 에이전트 Secret, 홈 PVC를 만든다. 요청량은 CPU 250m, 메모리 512Mi이며 상한은 1 CPU, 1Gi다. 홈은 기본 10Gi다. 작업 파일과 가상환경은 /home/coder 아래에 저장한다. 중지하면 Deployment와 토큰 Secret이 제거되고 PVC가 유지된다. 삭제하면 PVC도 해제되며 Retain PV의 회수는 관리자가 처리한다.

workspace-local은 노드 로컬이다. 노드 장애 시 다른 노드에 자동 이전되지 않는다. Coder DB와 홈 볼륨은 각각 백업한다. DB에는 Terraform 상태와 민감한 값이 포함될 수 있어 백업 접근을 통제한다. 스토리지 변경 시 기존 클레임의 속성을 직접 변경하지 않고 새 템플릿과 새 볼륨으로 이전한다.
