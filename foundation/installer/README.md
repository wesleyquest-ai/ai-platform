# AI Platform Installer

| 명령 실행 위치 | 기본 방식 | 안내 |
|---|---|---|
| ai-platform 최상위 폴더 | Local | [첫 서버에서 설치](../../docs/매뉴얼/로컬-설치.md) |
| 독립 배포 묶음 | Remote | [관리 장비에서 설치](../../docs/매뉴얼/원격-설치.md) |

**아래 이미지 준비는 Remote에만 필요합니다.** 최상위 폴더에서도 `./platform-installer --remote`로 실행할 수 있습니다.

## 구성

- 루트 `platform-installer`에서 실행합니다. `cli.sh`는 로컬과 원격 실행을 선택하고 `run.sh`는 공통 설치 단계를 실행합니다.
- `local/init.py`는 첫 서버의 인벤토리를 만듭니다.
- `remote/`에는 원격 API 접근 설정과 설치 이미지 빌드 파일이 있습니다.

설치 API 2부터 스크립트 경로가 변경됐습니다. 두 저장소를 함께 업데이트하고 원격 설치용 이미지는 다시 빌드합니다. 기존 클러스터를 재설치할 필요는 없습니다.

## 이미지 준비

**이미지를 받은 운영자**는 빌드를 생략합니다. 검증한 이미지 주소를 INSTALLER_IMAGE에 지정하고 같은 버전의 platform-installer를 사용하세요. 관리 장비에서 일반 계정으로 실행합니다. Podman은 RUNTIME=podman을 사용합니다.

**빌드 묶음을 받은 경우** 빈 디렉터리에서 아래 명령을 실행합니다. 이 묶음은 Containerfile, Ansible 실행 파일과 플레이북, Helm, kubectl, 실행 CLI를 포함하는 빌드 입력입니다. 실제 이미지와 GitOps 체크아웃은 별도입니다. 베이스 이미지와 시스템·Python 패키지를 내려받을 수 있어야 합니다.

```bash
tar -xzf ai-platform-installer-build.tar.gz
docker build -t ai-platform-installer:dev -f Containerfile .
./platform-installer help
```

**소스에서 빌드하는 담당자**는 관리용 빌드 환경의 foundation/installer/remote에서 다음을 실행합니다. Linux amd64와 Python 3.12, curl, tar, sha256sum을 사용합니다. Ansible Builder를 이미 설치했다면 가상환경 준비를 생략합니다.

```bash
python3.12 -m venv "$HOME/.venvs/platform-builder"
source "$HOME/.venvs/platform-builder/bin/activate"
python -m pip install ansible-builder==3.1.1
./build.sh --check
./build.sh
```

빌드 장비가 별도라면 마지막 명령을 `./build.sh --bundle "$HOME/ai-platform-installer-build.tar.gz"`로 바꿉니다. --check는 빌드 컨텍스트와 다운로드 도구의 체크섬 및 실행 버전을 검사합니다. 빌드 후 아래 명령으로 이미지 안의 도구도 확인합니다.

```bash
docker run --rm --entrypoint /bin/bash ai-platform-installer:dev -ec 'ansible-playbook --version && helm version --short && kubectl version --client'
```

[Ansible Builder v3](https://docs.ansible.com/projects/builder/en/latest/definition/) 정의에 CentOS Stream 10 amd64 베이스 다이제스트, ansible-core와 runner 버전을 지정했습니다. build.sh의 Helm과 kubectl 버전을 변경하면 공식 배포 파일의 체크섬도 갱신합니다. 시스템 패키지와 간접 의존성은 빌드 시점에 따라 달라질 수 있습니다. 고객사에는 시험한 이미지의 다이제스트와 함께 CLI 및 대응 GitOps 커밋을 전달합니다.

## 서비스 주소 확인

기본값은 컨테이너의 DNS입니다. [원격 설치 안내](../../docs/매뉴얼/원격-설치.md#사내-dns가-없을-때)에 따라 PLATFORM_INGRESS_IP나 사이트의 ingress-ip.txt를 지정하면 실행 파일이 [Docker](https://docs.docker.com/reference/cli/docker/container/run/#add-host) 또는 [Podman](https://docs.podman.io/en/latest/markdown/podman-run.1.html)의 --add-host를 구성합니다. verify dns와 verify https는 클러스터 접근 권한을 전달하지 않습니다. verify https는 공개 인증서만 사용하고 필요할 때 PLATFORM_CA_CERT로 경로를 지정합니다.

## 실행 범위

- preflight, install, node add, access는 SSH 전용입니다. 호스트 키 확인을 강제하며 관리 장비의 전용 SSH 에이전트 소켓만 전달합니다. access는 명시적으로 호출할 때만 관리자 kubeconfig를 사이트 경로에 기록합니다.
- 나머지 단계는 읽기 전용 GitOps 체크아웃과 kubeconfig를 사용합니다. 서비스 검증은 CA 공개 인증서만 전달합니다. 인증서 발급 단계에서만 CA 키를 읽습니다.
- 모든 실행에 비루트 UID, 읽기 전용 루트 파일시스템, 임시 /tmp를 사용합니다. 기존 Docker 소켓이나 개인키 파일을 Installer 안에 마운트하지 않습니다. Docker 데몬과 CLI는 같은 Linux 장비에서 실행해야 합니다.
- 최초 범위는 단일 제어면과 복수 워커, 온라인 설치입니다. 원격 재구축, HA 전환, 폐쇄망 번들은 포함하지 않습니다. 실서버 적용 전에 전용 시험 환경에서 신규 설치, 재실행, 워커 추가를 확인합니다.

## 설정과 버전

Local에서 `init`은 인벤토리의 첫 두 주석에 GitOps 경로와 선택한 IPv4를 저장합니다. 환경 변수 `PLATFORM_GITOPS`, `PLATFORM_INGRESS_IP`가 우선합니다. DNS로 전환하려면 두 번째 주석의 IP를 지우고 `unset PLATFORM_INGRESS_IP`를 실행합니다. 기존 인벤토리는 계속 환경 변수를 사용합니다.

`version`은 클러스터 접속 없이 Git 태그 또는 커밋과 GitOps의 포털 이미지 태그를 표시합니다. 독립 묶음처럼 Git 이력이 없으면 `unversioned`입니다. 설치 인터페이스가 바뀌면 실행 파일의 `api`와 GitOps의 `clusters/onprem/installer-api`를 함께 변경하고 원격 이미지를 다시 빌드하세요. `status`에는 실제 클러스터 접근 권한이 필요합니다.

## Coder 설치

[설치 검증 안내](../../docs/매뉴얼/설치-검증.md)에 따라 `coder --check`, `coder --prepare`, `coder --deploy`, `coder --activate` 순서로 진행합니다. 준비와 배포는 각각 등록 전 검사를 다시 수행합니다. 두 저장소 모두 해당 단계를 지원하는 버전을 사용하고 원격 설치 이미지는 다시 빌드합니다. 준비 단계에는 사이트 CA 디렉터리, 배포와 활성화 단계에는 공개 CA 인증서만 마운트합니다.

## 선택형 Workspace NFS

`./platform-installer storage --init`에서 1은 기존 local-path 유지, 2는 경로 감지(기본), 3은 외부 NFS 직접 입력이다. 1은 설정 파일을 만들지 않고 NFS 설치를 생략한다. 2는 로컬 디스크를 관리형 NFS로 구성하거나 이미 마운트된 NAS의 서버와 원본 경로를 찾는다. 감지한 원본이 바뀌면 설치를 중단한다. 기존 nfs.yaml은 초기화 없이 사용한다.

관리형은 전용 NFSv4.1 이상 서버를 사용한다. `storage --check`로 각 노드 경로와 방화벽을 검사한다. UFW 정책이 필요하면 `storage --configure-firewall`을 실행하고 다시 검사한다. 직접 관리하는 외부 방화벽은 관리자가 노드별 접근을 검증한 뒤에만 `firewall: external`로 표시한다. `verify storage`는 임시 홈과 프로젝트별 검사 Pod 및 파일을 만들고 정리한다. 프로젝트가 없으면 공유 검사는 건너뛴다. 외부 NAS 사용 시 프로젝트 데이터 정리는 수동이다.

 기본 루트는 `/srv/ai-platform`이며 클러스터 ID별로 workspaces, projects, shared를 구분한다. GitOps의 `platform/storage/README.md`에서 경로, 할당량과 내보내기 권한을 확인한다. `storage --render`로 미리 보고 `storage --check`, `storage --install`, `verify storage` 순서로 진행한다. 관리형은 제어면 IPv4와 마운트 경로·UUID·여유 공간을 확인한다. 프로젝트 목록은 GitOps 정의에서 읽고 설치 후 제어면의 ai-platform-nfs.timer가 포털 카탈로그를 확인해 신규 정적 PV와 PVC를 만든다. 관리형은 해당 디렉터리와 export도 준비한다. NAS의 경로와 권한은 관리자가 준비한다. 설치 성공 시 새 홈용 템플릿 설정만 nfs로 변경한다. 새 템플릿을 등록하면 개인 홈은 삭제 시 정리되고 두 공유 공간은 별도 유지된다. DB와 기존 볼륨은 변경하지 않는다.

## 프로젝트 영구 삭제와 NFS

포털의 영구 삭제에서 관리자가 확인한 Namespace UID, PVC UID와 PV 이름을 저장한다. 워크로드 종료와 삭제 보호 해제 후 관리형 NFS에서 제어면이 승인된 Coder 홈과 프로젝트 파일을 정리한다. 전체 공유 데이터는 유지한다. 별도 PVC, 소유권 변경, 진행 중인 마운트나 정리 실패가 확인되면 완료로 처리하지 않는다. Namespace만 삭제하면 프로젝트 공유 폴더는 남지만 Delete 정책인 개인 홈은 삭제될 수 있다. Coder 서버의 Workspace 등록 정보는 별도 관리한다.

업그레이드 시 GitOps와 설치 도구를 함께 갱신하고 NFS 설치를 재실행한 뒤 포털 백엔드와 프론트엔드를 배포한다. 기존 프로젝트나 운영 파일로 삭제를 시험하지 않는다. 절차와 지원 경로는 GitOps의 `platform/storage/README.md`를 확인한다.

스토리지 패키지는 설치 도구의 Python과 시스템 Python 버전이 달라도 사용할 수 있도록 apt-get으로 관리한다. `storage --check`는 각 노드의 로컬 APT 인덱스로 설치를 시뮬레이션한다. 클라이언트는 nfs-common, 제어면은 python3-yaml과 python3-jinja2, 관리형 제어면은 nfs-kernel-server도 검사한다. 인덱스를 갱신하거나 패키지를 설치하지 않는다. 패키지를 찾을 수 없으면 해당 서버의 Ubuntu 저장소 설정과 인덱스를 확인한다. `storage --install`은 누락된 패키지를 설치하며 패키지 제거가 필요한 경우 중단한다.

관리형 NFS에서 `+4 +4.1`만 표시되고 `-4.0`이 없으면 4.0도 활성화된 상태다. 서버 시작 전에 커널의 버전 설정을 적용하고 시작 후 다시 검사한다. 첫 설치가 이 단계에서 중단되면 `storage --check`로 확인한 뒤 `storage --install`을 다시 실행한다. 기존 플랫폼 서비스와 수신 주소가 일치하고 내보내기 파일과 활성 export가 없을 때만 `RESTART_UNPUBLISHED_NFS`를 표시하고 설치에서 NFS 서버를 재시작한다. 기존 공유가 있으면 자동 재시작하지 않는다. 검사만 실행할 때에는 서비스 상태를 바꾸지 않는다.
