# Foundation

처음 설치할 때는 [첫 서버에서 설치하기](../docs/installation/로컬-설치.md)를 따르세요. 이 문서에는 개별 Ansible 명령과 운영 절차가 있습니다.

[원격 설치](../docs/installation/원격-설치.md) · [이미지 빌드](installer/README.md) · [Ansible 상세 가이드](../docs/installation/사전준비.md)

플랫폼의 기본 구성은 **K3s 클러스터 하나에 제어면 서버 한 대와 추가 워커**를 두는 방식입니다. 처음에는 서버 한 대에서 제어면과 워크로드를 실행하고, 장비가 준비되는 대로 같은 클러스터에 워커를 등록합니다. 같은 인벤토리로 신규·기존 노드 점검, 온라인 첫 서버 설치, 워커 등록, 자원 측정과 예약을 관리합니다.

같은 호스트에서 K3s 밖에 GitLab과 내장 Container Registry를 설치할 때는 [GitLab 구성](gitlab/README.md)을 사용합니다.

노드별 디스크와 CSI 드라이버 설치 조건은 [스토리지 구축 순서](../docs/architecture/스토리지.md)에 따라 `ansible/playbooks/inspect-storage.yaml`로 확인합니다.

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

## 공통 인벤토리

[hosts.example.yaml](inventories/main/hosts.example.yaml)을 한 번만 복사합니다. 실제 주소와 사용자는 Git에서 제외되는 `hosts.local.yaml`에 작성하고 SSH 인증은 키 또는 SSH 에이전트를 사용합니다. 기존 개별 인벤토리의 접속 정보와 자원 예약값은 해당 노드 아래로 옮깁니다. 점검 모드는 서비스 상태로 판단하므로 `foundation_preflight_mode`는 필요 없습니다.

```bash
cp -n inventories/main/hosts.example.yaml inventories/main/hosts.local.yaml
```

- `k3s_servers`에는 제어면, `k3s_agents`에는 워커를 등록합니다. 워커가 없으면 워커 그룹 전체를 생략합니다. 한 인벤토리는 한 클러스터만 관리합니다.
- 호스트 키는 실제 Kubernetes 노드명으로 지정합니다. 별칭이 필요하면 호스트에 `k3s_node_name`을 지정합니다. 새 노드는 해당 이름으로 설치됩니다. 각 노드의 이름과 machine ID가 고유해야 합니다.
- `foundation_k3s_version`은 [릴리스](https://github.com/k3s-io/k3s/releases)의 정확한 태그입니다. 기존 서버에 워커를 추가하면 `sudo k3s --version`에서 확인한 서버 버전을 사용합니다.
- `k3s_server_host`는 워커에서 제어면에 연결할 IPv4 주소 또는 DNS 이름입니다. SSH 접속 주소와 달라도 됩니다. 스킴이나 포트는 넣지 않습니다. 워커가 없으면 생략할 수 있습니다.
- `-K`는 sudo 암호를 묻습니다. 암호 없는 sudo를 사용하면 생략합니다. `--limit`에는 인벤토리 호스트 키를 사용합니다.

### 기존 단일 서버에서 직접 실행하는 예시

`sudo k3s kubectl get nodes`에서 노드명이 `main-node-01`인 경우 아래처럼 시작합니다. 기존 노드의 이름이 다르면 예시의 키와 이후 `--limit` 값을 실제 이름으로 바꿉니다. `local`은 Ansible을 실행하는 장비 자체를 가리키므로 서버 터미널에서 실행합니다. 기존 클러스터는 점검 후 [자원 측정](../docs/operations/노드-관리.md#노드별-자원-측정)으로 이동합니다.

```yaml
all:
  children:
    k3s_servers:
      hosts:
        main-node-01:
          ansible_connection: local
          ansible_python_interpreter: "{{ ansible_playbook_python }}"
```

## 신규 및 기존 노드 사전 점검

```bash
uvx --python 3.12 --from 'ansible-core>=2.20,<2.21' ansible-playbook \
  -i inventories/main/hosts.local.yaml ansible/playbooks/preflight.yaml -K
```

인벤토리의 서버와 워커에서 실제 노드 이름이 중복되면 중단합니다. 신규 노드의 필수 도구, cgroup 경로, 머신 ID와 kubeadm 설치 흔적도 확인합니다. 기존 제어면은 API 버전, 노드별 Ready 상태, IngressClass와 StorageClass를 조회합니다. 인벤토리 역할과 서비스가 다르거나 서비스가 정지된 경우 중단합니다. 새 노드에서는 Linux, systemd, 아키텍처, 2 vCPU, 1900 MiB RAM, 기본 경로, 디스크 여유 공간(기본 10 GiB), 기존 설치 흔적과 TCP 80·443·6443 리스너와 로컬 Docker 공개 포트를 확인합니다. 이 수치는 서버와 워커에 공통으로 적용하는 초기 운영 기준입니다. [K3s 네트워크 요구사항](https://docs.k3s.io/installation/requirements)에 따라 노드 간 연결도 확인합니다.

## 온라인 첫 서버 설치

`k3s_servers`에 서버가 정확히 한 대 있을 때만 설치합니다. 워커가 같은 인벤토리에 있어도 설치 대상에 포함되지 않습니다. 설치와 워커 등록에는 sudo, flock, 기본 데이터 경로와 GitHub 및 이미지 레지스트리 접근이 필요합니다. 두 명령 모두 `--check`를 추가하면 설치 전 점검만 수행합니다.

```bash
uvx --python 3.12 --from 'ansible-core>=2.20,<2.21' ansible-playbook \
  -i inventories/main/hosts.local.yaml ansible/playbooks/install-k3s.yaml -K
```

설치 후 해당 노드의 machine ID와 Ready를 확인합니다. 설치와 워커 등록 플레이북은 기존 노드도 동일하게 확인한 뒤 재설치와 업그레이드를 건너뜁니다. 설치 중 실패하면 서비스와 남은 파일을 먼저 확인합니다. 기존 데이터를 자동 삭제하지 않습니다.

## 온라인 워커 등록

제어면이 Ready이면 같은 인벤토리에 워커를 추가합니다. 첫 서버 또는 `k3s_query_server`로 지정한 서버에 Ansible이 접속할 수 있어야 합니다. 예시는 새 워커 한 대만 대상으로 합니다. 모든 워커를 순차 처리하려면 `--limit main-node-02`를 생략합니다.

```bash
uvx --python 3.12 --from 'ansible-core>=2.20,<2.21' ansible-playbook \
  -i inventories/main/hosts.local.yaml ansible/playbooks/join-agents.yaml \
  --limit main-node-02 -K
```

워커에서 제어면 TCP 6443 연결을 확인하고 서버 버전과 노드 중복 여부를 검사합니다. 실제 등록 시에만 서버의 `/var/lib/rancher/k3s/server/agent-token`에서 CA 해시가 포함된 토큰을 읽어 워커의 `/etc/rancher/k3s/agent-token`에 root 전용으로 저장합니다. [K3s 에이전트](https://docs.k3s.io/cli/agent)는 이 파일을 재시작 시에도 사용합니다. 별도 [agent 토큰](https://docs.k3s.io/cli/token#agent)을 설정하지 않으면 서버 토큰과 동일하므로 워커 접근 권한을 제한하고 가능하면 전용 토큰을 사용합니다. 토큰 교체 시 워커의 파일도 갱신해야 합니다.

## 제어면 고가용성 설치

내장 etcd를 사용하는 새 HA 클러스터는 첫 서버를 `--cluster-init`으로 시작하고, 나머지 제어면 노드를 같은 클러스터에 `server`로 등록합니다. 서버 간 설정과 등록 주소를 맞춘 뒤 워커를 연결합니다. 현재 Ansible 플레이북은 독립 서버 한 대를 설치하므로, HA 구성은 해당 K3s 절차를 사용합니다. [내장 etcd HA](https://docs.k3s.io/datastore/ha-embedded) · [외부 데이터스토어 HA](https://docs.k3s.io/datastore/ha)

## 오프라인 설치

외부 접근이 가능한 준비 장비에서 설치 스크립트와 노드별 아키텍처에 맞는 K3s 바이너리, 같은 릴리스의 기본 이미지 번들과 체크섬을 확보합니다. 체크섬을 검증한 뒤 반입합니다. 내부 Registry로 기본 이미지를 제공하는 경우 [K3s 사설 Registry 설정](https://docs.k3s.io/installation/private-registry)을 사용합니다. [K3s Air-Gap 설치](https://docs.k3s.io/installation/airgap)

1. 각 노드에 실행 가능한 K3s 바이너리를 `/usr/local/bin/k3s`로 두고, 이미지 번들을 쓰는 경우 `/var/lib/rancher/k3s/agent/images/`에 둡니다.
2. 첫 서버는 반입한 설치 스크립트를 `sudo env INSTALL_K3S_SKIP_DOWNLOAD=true sh ./install.sh server`로 실행합니다. 워커는 `K3S_URL`과 `K3S_TOKEN`을 넘겨 `agent`로 실행합니다. HA 서버는 같은 반입 절차와 HA 서버 설치 옵션을 함께 사용합니다.
3. 제어면에서 노드가 `Ready`이고 기본 Pod가 시작됐는지 확인합니다. 플랫폼 배포에 사용할 Git 저장소, Helm 차트, Argo CD·Grafana 등 서비스 이미지도 배포 환경에서 접근 가능한 위치에 별도로 준비합니다.

현재 Ansible 설치 플레이북은 인터넷에서 설치 스크립트를 받습니다. 오프라인 환경에서는 위의 반입 절차를 사용하며, Ansible까지 오프라인에서 실행할 경우 관리 장비의 Python·Ansible 실행 환경도 미리 준비합니다.

## 변경 사항 검증

저장소 루트에서 `bash foundation/tests/check.sh`를 실행합니다. GitHub Actions와 GitLab CI도 같은 명령으로 Installer, 포트 검사, 리소스 계산 테스트와 플레이북 구문을 확인합니다. 서버에 접속하거나 설치하지 않습니다.

## 선택한 노드의 스토리지 준비

[인벤토리 예시](inventories/main/hosts.example.yaml)의 노드에 필요한 옵션만 지정합니다. 기본값은 모두 비활성입니다. 스토리지 준비는 K3s 설치 및 노드 등록과 독립적입니다. 먼저 디스크를 조사하고 실제 제어면에서 아래 명령으로 변경을 확인합니다. 원격 제어 시 SSH 인벤토리를 사용합니다.

```bash
cd foundation
read -rp '대상 인벤토리 노드 이름: ' node
uvx --python 3.12 --from 'ansible-core>=2.20,<2.21' ansible-playbook \
  -i inventories/main/hosts.local.yaml ansible/playbooks/prepare-storage.yaml \
  --limit "$node" --check
```

대상과 계획을 검토한 뒤 같은 명령에서 `--check`만 제거합니다. Ubuntu에서 `storage_nfs_client`는 nfs-common, `storage_iscsi_client`는 open-iscsi 설치와 iscsid 시작을 요청합니다. 체크 모드에서는 서비스 시작을 생략합니다. 옵션을 꺼도 기존 패키지나 데이터는 제거하지 않습니다.

`storage_local_volume`은 이미 마운트한 전용 로컬 파일시스템에만 사용합니다. `findmnt -o TARGET,UUID,OPTIONS`로 실제 마운트 경로와 UUID를 확인합니다. 정확한 마운트, UUID, 쓰기 가능 여부, 최소 여유 GiB를 확인한 다음 하위 `k3s-storage` 디렉터리만 준비합니다. 파티션, 포맷, fstab, K3s 설정은 변경하지 않습니다. 노드별 경로를 프로비저너에 등록하는 작업은 별도이며 재부팅 후 마운트를 먼저 검증해야 합니다.
