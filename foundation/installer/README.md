# AI Platform Installer

로컬 설치기는 `PLATFORM_INVENTORY`가 있으면 그 경로를 우선한다. 기본 경로는 `foundation/inventories/<클러스터 ID>/hosts.local.yaml`이다. 기본 클러스터 `main`에서 새 파일이 없을 때만 이전 `inventories/development/hosts.local.yaml`을 읽는다. 기존 파일이 있으면 새 예시로 덮어쓰지 않는다. 다른 클러스터는 해당 ID의 인벤토리를 따로 준비한다. 원격 설치는 기존 `$PLATFORM_SITE/inventory.yaml`을 사용한다.

## 클러스터 선택

기본 클러스터 ID는 `main`이다. 설치기와 CI의 `PLATFORM_CLUSTER_ID`로 `clusters/<id>`와 `apps/portal/overlays/<id>`를 함께 선택한다. 클러스터마다 독립적인 Argo CD를 사용하므로 공용 Application과 AppProject에는 클러스터 접두사를 붙이지 않는다. Git 브랜치, OS 호스트명, Kubernetes 노드명과 kubeconfig 이름은 별개다.

이 매뉴얼은 기본값을 사용한다. 다른 사이트는 독립 GitOps 저장소에서 클러스터와 Portal 오버레이 디렉터리를 같은 ID로 준비한다. 기존 사이트의 NFS 설정과 프로젝트를 복제하지 않는다. 예를 들어 `research-2`를 선택한 경우 설치와 CI에 같은 변수를 지정하고 GitOps 루트에서 다음 명령을 실행한다.

```bash
export PLATFORM_CLUSTER_ID=research-2
python3 "clusters/$PLATFORM_CLUSTER_ID/scripts/render_delivery.py"
bash projects/check.sh
```

렌더링은 Argo CD 경로와 Portal 컨테이너 환경변수를 갱신한다. 다른 터미널에서도 같은 ID를 지정하고 설치기 `version`으로 확인한다. 프로젝트 카탈로그와 플랫폼 설정이 저장소 단위로 공유되므로 한 저장소에서 독립 클러스터 여러 개를 동시에 운영하지 않는다.

기본 NFS 경로는 `<rootPath>/<cluster-id>`이다. 기존 경로가 클러스터 ID와 다르면 이전이 끝날 때까지 `storageId`로 지정한다.

| 명령 실행 위치 | 기본 방식 | 안내 |
|---|---|---|
| ai-platform 최상위 폴더 | Local | [첫 서버에서 설치](../../docs/installation/로컬-설치.md) |
| 독립 배포 묶음 | Remote | [관리 장비에서 설치](../../docs/installation/원격-설치.md) |

**아래 이미지 준비는 Remote에만 필요합니다.** 최상위 폴더에서도 `./platform-installer --remote`로 실행할 수 있습니다.

## 구성

- 루트 `platform-installer`에서 실행합니다. `cli.sh`는 로컬과 원격 실행을 선택하고 `run.sh`는 공통 설치 단계를 실행합니다.
- `local/init.py`는 첫 서버의 인벤토리를 만듭니다. [사이트 생성과 재사용](../../docs/installation/로컬-설치.md#단일-서버-인벤토리-만들기)을 확인합니다.
- `remote/`에는 원격 API 접근 설정과 설치 이미지 빌드 파일이 있습니다.

설치 API 12부터 GitOps Python 실행 파일은 snake_case를 사용합니다. 예전 경로를 직접 호출하는 자동화는 `render_delivery.py`, `verification/verify_platform.py`, `storage/manage.py` 등 새 경로로 변경합니다. `platform-installer` 명령은 그대로 사용합니다.

저장소 인증을 등록한 뒤 `database`, `projects` 순으로 진행합니다. 기존 서버는 GitOps의 platform/database/README.md에서 Keycloak과 Grafana 전환 순서를 먼저 확인합니다. 두 저장소를 함께 업데이트하고 원격 설치용 이미지는 다시 빌드합니다. 기존 클러스터를 재설치할 필요는 없습니다.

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
docker run --rm --read-only --tmpfs /tmp:mode=1777 -e HOME=/tmp \
  --entrypoint /bin/bash ai-platform-installer:dev -ec \
  'ansible-playbook --version && helm version --short && kubectl version --client && cmctl renew --help >/dev/null'
```

[Ansible Builder v3](https://docs.ansible.com/projects/builder/en/latest/definition/) 정의에 CentOS Stream 10 amd64 베이스 다이제스트, ansible-core와 runner 버전을 지정했습니다. build.sh의 Helm과 kubectl 버전을 변경하면 공식 배포 파일의 체크섬도 갱신합니다. 시스템 패키지와 간접 의존성은 빌드 시점에 따라 달라질 수 있습니다. 고객사에는 시험한 이미지의 다이제스트와 함께 CLI 및 대응 GitOps 커밋을 전달합니다.

## 서비스 주소 확인

기본값은 컨테이너의 DNS입니다. [원격 설치 안내](../../docs/installation/원격-설치.md#사내-dns가-없을-때)에 따라 PLATFORM_INGRESS_IP나 사이트의 ingress-ip.txt를 지정하면 실행 파일이 [Docker](https://docs.docker.com/reference/cli/docker/container/run/#add-host) 또는 [Podman](https://docs.podman.io/en/latest/markdown/podman-run.1.html)의 --add-host를 구성합니다. verify dns와 verify https는 클러스터 접근 권한을 전달하지 않습니다. verify https는 공개 인증서만 사용하고 필요할 때 PLATFORM_CA_CERT로 경로를 지정합니다.

## 실행 범위

- preflight, install, node add, access는 SSH 전용입니다. 호스트 키 확인을 강제하며 관리 장비의 전용 SSH 에이전트 소켓만 전달합니다. access는 명시적으로 호출할 때만 관리자 kubeconfig를 사이트 경로에 기록합니다.
- `delivery --check`는 읽기 전용 GitOps 복사본과 외부 인증 정보로 실행합니다. K3s와 SSH에 연결하지 않습니다. 사설 CA를 적용할 때는 노드 설정을 위해 SSH도 사용합니다.
- 클러스터에 접근하는 서비스 단계는 읽기 전용 GitOps 체크아웃과 kubeconfig를 사용합니다. 서비스 검증은 CA 공개 인증서만 전달합니다. 자체 발급 초기화 때만 중간 CA 키를 주입합니다. 루트 개인키는 오프라인에 보관합니다.
- 모든 실행에 비루트 UID, 읽기 전용 루트 파일시스템, 임시 /tmp를 사용합니다. 기존 Docker 소켓이나 개인키 파일을 Installer 안에 마운트하지 않습니다. Docker 데몬과 CLI는 같은 Linux 장비에서 실행해야 합니다.
- 단일 제어면과 복수 워커를 지원합니다. 폐쇄망에서는 노드 파일과 차트를 별도로 준비합니다. HA 전환과 폐쇄망 번들 생성은 포함하지 않습니다. 실서버 적용 전에 전용 시험 환경에서 신규 설치, 재실행, 워커 추가를 확인합니다.

## 설정 진단

인벤토리와 설정 파일을 준비한 뒤 저장소 루트에서 실행합니다. 원격에서는 명령 앞에 `--remote`를 붙입니다.

```bash
./platform-installer config show
./platform-installer config validate
./platform-installer plan --dns-mode private
./platform-installer doctor
```

- `config show`는 저장한 설치 선택과 도메인을 표시합니다. `config validate`는 설정 조합과 GitOps의 배포 경로 및 TLS 정책을 검사합니다.
- `plan`은 저장값과 제안한 값의 차이를 표시합니다. 대화형 입력과 관리자 IP 정책 변경은 지원하지 않습니다. 실제 클러스터와 비교하거나 설정을 저장하지 않습니다.
- `doctor`는 필수 도구 경로와 GitOps 렌더링 결과를 확인합니다. 폐쇄망에서는 Argo CD 차트 존재 여부와 자체 CA용 cert-manager 차트 체크섬도 검사합니다. 대상 노드와 실제 연결은 `preflight`와 `verify`에서 확인합니다.

## 설정과 버전

원격 명령은 로컬 런타임에서 이미지의 `io.ai-platform.installer-api` 라벨을 검사하고 확인한 이미지 ID로 실행합니다. API 12 이미지라도 라벨이 없으면 다시 빌드하거나 새 이미지를 미리 내려받으세요. 자동으로 pull하지 않습니다. `version`과 `doctor`는 외부 인증 등록 기능의 지원 여부도 표시합니다. `delivery`는 `io.ai-platform.installer-delivery=1` 라벨을 확인한 뒤에만 인증 정보를 컨테이너에 전달합니다.

Local의 `init`은 인벤토리 첫 주석에 GitOps 경로를 기록하고 같은 경로에 `.settings.local.yaml`을 붙인 비공개 파일에 설치 선택을 저장합니다. 기존 인벤토리는 별도 설정이 없으면 예전 IP 주석과 환경 변수를 계속 사용합니다. `./platform-installer configure`로 설정을 만들거나 변경하고 `configure --check`로 검사합니다. 우선 적용되는 `PLATFORM_INGRESS_IP`를 DNS 전환 시 해제하세요. [설치 설정과 폐쇄망 준비](../../docs/installation/로컬-설치.md#설치-설정-선택과-변경)를 참고하세요. 원격 설치는 [사이트별 설정 파일](../../docs/installation/원격-설치.md#사이트-설정)을 사용합니다.

`version`은 클러스터 접속 없이 Git 태그 또는 커밋과 GitOps의 포털 이미지 태그를 표시합니다. 독립 묶음처럼 Git 이력이 없으면 `unversioned`입니다. 설치 인터페이스가 바뀌면 실행 파일의 `api`와 GitOps의 `clusters/main/installer-api`를 함께 변경하고 원격 이미지를 다시 빌드하세요. `status`에는 실제 클러스터 접근 권한이 필요합니다.

## 외부 Git과 Registry 연동

설치 전에 GitLab 또는 GitHub 저장소, Registry, CI Runner와 이미지를 준비합니다. GitLab 서버 설치, 사용자 관리, 토큰 발급과 서버 인증서 갱신은 외부 운영자가 담당합니다. 관리 장비와 클러스터에서 각 서비스의 DNS와 HTTPS가 동작해야 합니다.

1. 신뢰할 수 있는 GitOps 복사본의 `clusters/<id>/config/delivery.yaml`에서 Git 주소와 저장소, 이미지 경로, Secret 이름을 확인합니다. 해당 사이트의 `render_delivery.py`를 실행하고 포털 두 이미지의 태그를 실제 발행 값과 맞춥니다. 설치 설정의 `git_provider`와 `registry_provider`를 확인합니다. 사내 GitLab Registry는 두 항목 모두 `gitlab`입니다.
2. 아래 인증 정보를 준비합니다. 기본은 터미널 입력입니다. 자동 실행 시 Git 작업 트리 밖에 실행 사용자 소유의 0600 YAML 파일을 만들고 아래 다섯 키에 문자열을 저장한 뒤 `PLATFORM_DELIVERY_CREDENTIALS`에 파일 경로만 지정합니다. 사설 CA를 사용하면 Git과 Registry에 필요한 공개 CA 인증서 PEM 묶음의 경로를 `PLATFORM_DELIVERY_CA`로 지정합니다. 개인 키를 넣지 않습니다.

| 키 | 사용처 |
|---|---|
| `git_user`, `git_token` | Argo CD의 GitOps 읽기 계정과 토큰. GitLab Deploy Token은 `read_repository` 사용 |
| `writer_token` | 포털 전용 GitOps 쓰기 토큰. GitLab Project Access Token은 `write_repository` 및 보호된 main에 Push할 권한 필요. HTTPS 사용자명은 포털과 동일하게 GitLab은 `oauth2`, GitHub는 `x-access-token` 사용 |
| `registry_user`, `registry_token` | 포털 이미지 읽기 계정과 토큰. GitLab Deploy Token은 `read_registry` 사용 |

3. 인벤토리 준비 후 설치 전에 `./platform-installer delivery --check`로 Git main 조회, Git 쓰기 서비스 접근과 두 이미지의 manifest를 확인합니다. 저장소에 커밋하지 않습니다. 보호 브랜치 규칙은 별도 확인합니다. Registry 토큰 서비스는 같은 Registry 또는 Git 원본의 HTTPS 주소만 허용합니다.
4. `bootstrap` 후 `repo` 대신 `./platform-installer delivery --apply`를 실행합니다. 원격에서는 최신 설치 이미지를 다시 빌드하고 `./platform-installer --remote delivery --apply`처럼 실행합니다. CA가 있으면 원격 SSH 에이전트와 known_hosts도 필요합니다. 기존 값이 다르면 적용 전에 멈춥니다. 같은 저장소의 인증 정보를 교체할 때만 `--rotate`를 사용합니다. Git 공급자 전환은 별도 절차입니다.
5. 포털 설치 후 같은 입력으로 `./platform-installer delivery --verify`를 실행합니다. 외부 접근과 등록된 값, Argo CD 포털 원본 및 동기화 상태, 백엔드와 프론트엔드의 롤아웃을 검사합니다. 기존 토큰은 검증 후 발급처에서 폐기합니다.

사설 CA를 등록하거나 교체할 때 원격 서버에서 sudo 암호가 필요하면 `--apply` 또는 `--rotate` 뒤에 `--ask-become-pass`를 추가합니다. 로컬 기본값은 암호 입력이며 암호 없는 sudo 환경에서는 `--no-become-pass`를 사용합니다.

사설 CA는 Argo CD와 포털의 신뢰 목록에 포함합니다. Ansible은 인벤토리의 K3s 노드별로 Registry TLS 설정을 병합합니다. 기존 별도 CA 파일은 내용이 일치할 때 유지합니다. 관리하는 설정이 바뀌면 노드별로 K3s 서비스를 재시작하므로 단일 서버는 점검 시간에 적용합니다. 서버의 `/etc/rancher/k3s/platform-registry.json`에는 신규 워커가 사용할 Registry 주소와 공개 CA만 저장합니다. `node add`는 워커 첫 기동 전에 이를 반영합니다. 실행 중인 포털의 쓰기 토큰이나 CA를 변경하면 백엔드를 순차 재시작합니다.
