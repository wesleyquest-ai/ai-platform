# Foundation

플랫폼의 기본 구성은 **K3s 클러스터 하나에 제어면 서버 한 대와 추가 워커**를 두는 방식입니다. 처음에는 서버 한 대에서 제어면과 워크로드를 실행하고, 장비가 준비되는 대로 같은 클러스터에 워커를 등록합니다. 현재 Foundation의 Ansible 설치 플레이북은 온라인 환경에서 첫 서버를 준비합니다. `preflight.yaml`은 기존 클러스터 조회와 새 서버 사전 점검을 읽기 전용으로 실행합니다.

같은 호스트에서 K3s 밖에 GitLab과 내장 Container Registry를 설치할 때는 [GitLab 구성](gitlab/README.md)을 사용합니다.

## 설치 경로 선택

| 최종 구성 | 첫 작업 | 다음 작업 |
| --- | --- | --- |
| 기본 구성 | 첫 노드를 `server`로 설치하고 `Ready` 확인 | 준비된 장비부터 같은 클러스터에 `agent`로 등록 |
| 기존 클러스터에 워커만 추가 | 기존 제어면 주소와 등록 토큰 확인 | 새 노드를 `agent`로 등록 |
| 제어면 고가용성 | 첫 노드부터 HA 서버 구성으로 설치 | 나머지 제어면 노드를 `server`로 연결한 뒤 필요한 워커를 `agent`로 등록 |

한 대의 `server`에 여러 `agent`를 연결하면 워크로드를 여러 노드에 분산할 수 있고, 제어면은 서버 한 대가 담당합니다. 내장 etcd로 제어면 HA를 구성하는 경우 서버 세 대 이상을 홀수로 배치합니다. [K3s 노드 등록](https://docs.k3s.io/quick-start) · [K3s 내장 etcd HA](https://docs.k3s.io/datastore/ha-embedded)

| 다운로드 조건 | 설치 경로 |
| --- | --- |
| 대상 노드에서 K3s 설치 파일과 필요한 이미지에 접근 가능 | 역할에 따라 [온라인 첫 서버 설치](#온라인-첫-서버-설치) 또는 [온라인 워커 등록](#온라인-워커-등록) 사용 |
| 대상 노드에서 외부 다운로드 불가 | 외부 접근이 가능한 준비 장비에서 설치 파일과 이미지를 확보해 [오프라인 설치](#오프라인-설치) 절차로 반입 |

인터넷 접근과 클러스터 내부 통신을 각각 확인합니다. 오프라인 워커도 제어면 주소의 TCP 6443과 사용 중인 CNI에 필요한 노드 간 포트에 접근해야 합니다. [K3s 네트워크 요구사항](https://docs.k3s.io/installation/requirements#networking)

## 실행 환경

- Ansible을 실행하는 관리 PC나 서버에서는 `ansible-core 2.20.x`와 Python 3.12를 사용합니다. 예제는 `uv`로 실행하며, Python이나 패키지를 자동으로 내려받는 경우 이 장비에도 다운로드 경로가 필요합니다. [Ansible 지원 버전](https://docs.ansible.com/projects/ansible/latest/reference_appendices/release_and_maintenance.html) · [uv의 Python 관리](https://docs.astral.sh/uv/concepts/python-versions/)
- SSH 대상 노드에는 Ansible 모듈 실행용 Python 3.9–3.14가 필요합니다. 새 서버 예제는 systemd 기반 Linux 서버와 `iproute2`, GNU `df`를 기준으로 합니다.
- 아래 명령은 `foundation/` 디렉터리에서 실행합니다.

## 기존 K3s 클러스터

K3s 서버 터미널에서 실행하면 점검 인벤토리의 `localhost`가 해당 서버를 가리킵니다. `-K`는 서버의 `sudo` 암호를 묻습니다. 서버에서 직접 실행할 때 IP나 SSH 정보는 필요 없습니다.

```bash
uvx --python 3.12 --from 'ansible-core>=2.20,<2.21' ansible-playbook \
  -i inventories/development/cluster-check-local.yaml \
  ansible/playbooks/preflight.yaml -K
```

API 서버 버전, 등록 노드 수, IngressClass와 StorageClass 목록을 표시합니다. 노드가 없거나 하나라도 `Ready`가 아니면 실패합니다. 클래스 목록을 조회할 수 있어야 하며, 목록이 비어 있으면 공통 구성 설계에 참고할 결과로 표시합니다.

## 신규 K3s 서버 사전 점검

테스트 VM이나 승인된 테스트 서버를 준비한 뒤 예시 인벤토리를 복사하여 주소, 포트, SSH 사용자를 변경합니다. `foundation_storage_path`에는 데이터가 올라갈 파일시스템의 **이미 존재하는 디렉터리**를 지정합니다. 경로는 호스트의 여유 공간을 확인하는 데 사용합니다.

```bash
cp inventories/development/control-plane-ssh.example.yaml inventories/development/control-plane-ssh.local.yaml
```

```bash
uvx --python 3.12 --from 'ansible-core>=2.20,<2.21' ansible-playbook \
  -i inventories/development/control-plane-ssh.local.yaml \
  ansible/playbooks/preflight.yaml
```

OS와 아키텍처, systemd, CPU와 RAM, 기본 네트워크 경로, 디스크 여유 공간, 표준 K3s 서비스 유무, TCP 6443 리스너를 확인합니다. RAM은 K3s 서버의 2 GB 기준에 대응해 OS가 보고하는 값 1900 MiB 이상을 확인합니다. 디스크 10 GiB는 초기 검증용 기본값이며 `foundation_min_disk_gib`로 지정할 수 있습니다. 이 점검은 단일 서버 후보 기준입니다. 클러스터 외부의 방화벽과 노드 간 연결성은 별도로 검증합니다. [K3s 요구사항](https://docs.k3s.io/installation/requirements)

서버별 인벤토리는 Git에서 제외하는 `*.local.yaml`로 두고, 인증정보는 SSH 키나 SSH 에이전트로 관리합니다.

첫 제어면 서버에서 직접 사전 점검할 때는 위 명령에 `-i inventories/development/control-plane-local.yaml`을 지정합니다.

## 온라인 첫 서버 설치

첫 제어면 서버의 터미널에서 [control-plane-local.yaml](inventories/development/control-plane-local.yaml)을 사용합니다. 이 인벤토리의 `localhost`는 명령을 실행하는 장비입니다. 이 절차는 제어면 서버 한 대를 설치하며, 이후 같은 클러스터에 워커를 추가할 수 있습니다.

SSH로 설치할 때는 `control-plane-ssh.local.yaml`을 사용하고 `foundation_k3s_version`에 [K3s 릴리스](https://github.com/k3s-io/k3s/releases)의 정확한 태그를 `vX.Y.Z+k3sN` 형식으로 지정합니다. 두 방식 모두 대상 서버에서 `sudo` 권한과 `flock`(`util-linux`)이 필요하며, 대상 서버가 GitHub와 K3s가 사용하는 컨테이너 레지스트리에 접속할 수 있어야 합니다.

설치 전에 같은 신규 서버 사전 점검을 실행합니다. K3s 기본 데이터 경로(`/var/lib/rancher/k3s`)를 사용하므로 `foundation_storage_path`는 `/var/lib`로 유지합니다. 배포 전에 기존 K3s 서비스나 표준 설치 경로가 감지되면 중단합니다. 실행 중 설치가 일부 진행된 상태에서 실패하면 대상 서버의 서비스와 파일 상태를 확인한 뒤 복구합니다.

`--check`를 붙이면 대상 서버에 접속해 사전 점검만 실행합니다. 아래 명령은 K3s를 설치하고, 노드가 한 대 등록되어 `Ready`가 될 때까지 기다립니다. `sudo` 암호가 필요한 환경에서는 `-K`를 추가합니다.

```bash
uv tool run --python 3.12 --from 'ansible-core>=2.20,<2.21' ansible-playbook \
  -i inventories/development/control-plane-local.yaml \
  ansible/playbooks/install-k3s.yaml
```

첫 서버가 `Ready`이면 플랫폼 구성요소를 배포할 수 있습니다. 나머지 장비가 준비되면 각 장비에서 워커 등록 절차를 실행합니다. 첫 서버는 계속 같은 클러스터의 제어면을 맡습니다.

## 온라인 워커 등록

기존 제어면에서 `sudo k3s --version`으로 버전을 확인합니다. 워커 등록에는 가능하면 서버에서 별도로 설정한 agent 토큰을 사용합니다. 기본 데이터 경로에서 `/var/lib/rancher/k3s/server/agent-token`은 등록 토큰을 가리키며, 별도 agent 토큰을 설정하지 않은 서버에서는 이 경로가 서버 토큰에 연결됩니다. 토큰은 Git에 저장하지 않습니다. [K3s 토큰 유형](https://docs.k3s.io/cli/token#agent)

새 워커에서 제어면 HTTPS 주소, 동일한 K3s 버전, 등록 토큰을 입력합니다. 여러 워커를 추가할 때는 각 노드에 고유한 호스트 이름을 지정하고 같은 절차를 실행합니다. [K3s 워커 등록](https://docs.k3s.io/quick-start#install-script)

```bash
(
  set -euo pipefail
  read -r -p '제어면 주소 (https://호스트:6443) ' k3s_server_url
  read -r -p 'K3s 버전 (vX.Y.Z+k3sN) ' k3s_version
  read -rs -p '워커 등록 토큰 ' k3s_join_token
  printf '\n'
  test -n "$k3s_server_url" && test -n "$k3s_version" && test -n "$k3s_join_token" || exit 1
  curl -fsSL https://get.k3s.io | sudo env \
    INSTALL_K3S_VERSION="$k3s_version" K3S_URL="$k3s_server_url" \
    K3S_TOKEN="$k3s_join_token" sh -s - agent
)
```

제어면에서 `sudo k3s kubectl get nodes -o wide`를 실행해 새 워커가 `Ready`인지 확인합니다. 이 등록 절차는 현재 Ansible 설치 플레이북과 별도로 실행합니다.

## 제어면 고가용성 설치

내장 etcd를 사용하는 새 HA 클러스터는 첫 서버를 `--cluster-init`으로 시작하고, 나머지 제어면 노드를 같은 클러스터에 `server`로 등록합니다. 서버 간 설정과 등록 주소를 맞춘 뒤 워커를 연결합니다. 현재 Ansible 플레이북은 독립 서버 한 대를 설치하므로, HA 구성은 해당 K3s 절차를 사용합니다. [내장 etcd HA](https://docs.k3s.io/datastore/ha-embedded) · [외부 데이터스토어 HA](https://docs.k3s.io/datastore/ha)

## 오프라인 설치

외부 접근이 가능한 준비 장비에서 설치 스크립트와 노드별 아키텍처에 맞는 K3s 바이너리, 같은 릴리스의 기본 이미지 번들과 체크섬을 확보합니다. 체크섬을 검증한 뒤 반입합니다. 사내 Registry로 기본 이미지를 제공하는 경우 [K3s 사설 Registry 설정](https://docs.k3s.io/installation/private-registry)을 사용합니다. [K3s Air-Gap 설치](https://docs.k3s.io/installation/airgap)

1. 각 노드에 실행 가능한 K3s 바이너리를 `/usr/local/bin/k3s`로 두고, 이미지 번들을 쓰는 경우 `/var/lib/rancher/k3s/agent/images/`에 둡니다.
2. 첫 서버는 반입한 설치 스크립트를 `sudo env INSTALL_K3S_SKIP_DOWNLOAD=true sh ./install.sh server`로 실행합니다. 워커는 `K3S_URL`과 `K3S_TOKEN`을 넘겨 `agent`로 실행합니다. HA 서버는 같은 반입 절차와 HA 서버 설치 옵션을 함께 사용합니다.
3. 제어면에서 노드가 `Ready`이고 기본 Pod가 시작됐는지 확인합니다. 플랫폼 배포에 사용할 Git 저장소, Helm 차트, Argo CD·Grafana 등 서비스 이미지도 사내에서 접근 가능한 위치에 별도로 준비합니다.

현재 Ansible 설치 플레이북은 인터넷에서 설치 스크립트를 받습니다. 오프라인 환경에서는 위의 반입 절차를 사용하며, Ansible까지 오프라인에서 실행할 경우 관리 장비의 Python·Ansible 실행 환경도 미리 준비합니다.
