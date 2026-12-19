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
- 최초 범위는 단일 제어면과 복수 워커, 온라인 설치입니다. 원격 재구축, HA 전환, 폐쇄망 번들, Coder 초기 구축은 포함하지 않습니다. 실서버 적용 전에 전용 시험 환경에서 신규 설치, 재실행, 워커 추가를 확인합니다.

## 설정과 버전

Local에서 `init`은 인벤토리의 첫 두 주석에 GitOps 경로와 선택한 IPv4를 저장합니다. 환경 변수 `PLATFORM_GITOPS`, `PLATFORM_INGRESS_IP`가 우선합니다. DNS로 전환하려면 두 번째 주석의 IP를 지우고 `unset PLATFORM_INGRESS_IP`를 실행합니다. 기존 인벤토리는 계속 환경 변수를 사용합니다.

`version`은 클러스터 접속 없이 Git 태그 또는 커밋과 GitOps의 포털 이미지 태그를 표시합니다. 독립 묶음처럼 Git 이력이 없으면 `unversioned`입니다. 설치 인터페이스가 바뀌면 실행 파일의 `api`와 GitOps의 `clusters/onprem/installer-api`를 함께 변경하고 원격 이미지를 다시 빌드하세요. `status`에는 실제 클러스터 접근 권한이 필요합니다.
