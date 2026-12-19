# Foundation

처음 설치할 때는 [첫 서버에서 설치하기](../docs/매뉴얼/로컬-설치.md)를 따르세요. 이 문서에는 개별 Ansible 명령과 운영 절차가 있습니다.

[원격 설치](../docs/매뉴얼/원격-설치.md) · [이미지 빌드](installer/README.md) · [Ansible 상세 가이드](../docs/operations/K3s-상세-구축.md)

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

[hosts.example.yaml](inventories/development/hosts.example.yaml)을 한 번만 복사합니다. 실제 주소와 사용자는 Git에서 제외되는 `hosts.local.yaml`에 작성하고 SSH 인증은 키 또는 SSH 에이전트를 사용합니다. 기존 개별 인벤토리의 접속 정보와 자원 예약값은 해당 노드 아래로 옮깁니다. 점검 모드는 서비스 상태로 판단하므로 `foundation_preflight_mode`는 필요 없습니다.

```bash
cp -n inventories/development/hosts.example.yaml inventories/development/hosts.local.yaml
```

- `k3s_servers`에는 제어면, `k3s_agents`에는 워커를 등록합니다. 워커가 없으면 워커 그룹 전체를 생략합니다. 한 인벤토리는 한 클러스터만 관리합니다.
- 호스트 키는 실제 Kubernetes 노드명으로 지정합니다. 별칭이 필요하면 호스트에 `k3s_node_name`을 지정합니다. 새 노드는 해당 이름으로 설치됩니다. 각 노드의 이름과 machine ID가 고유해야 합니다.
- `foundation_k3s_version`은 [릴리스](https://github.com/k3s-io/k3s/releases)의 정확한 태그입니다. 기존 서버에 워커를 추가하면 `sudo k3s --version`에서 확인한 서버 버전을 사용합니다.
- `k3s_server_host`는 워커에서 제어면에 연결할 IPv4 주소 또는 DNS 이름입니다. SSH 접속 주소와 달라도 됩니다. 스킴이나 포트는 넣지 않습니다. 워커가 없으면 생략할 수 있습니다.
- `-K`는 sudo 암호를 묻습니다. 암호 없는 sudo를 사용하면 생략합니다. `--limit`에는 인벤토리 호스트 키를 사용합니다.

### 기존 단일 서버에서 직접 실행하는 예시

`sudo k3s kubectl get nodes`에서 노드명이 `onprem-node-01`인 경우 아래처럼 시작합니다. 기존 노드의 이름이 다르면 예시의 키와 이후 `--limit` 값을 실제 이름으로 바꿉니다. `local`은 Ansible을 실행하는 장비 자체를 가리키므로 서버 터미널에서 실행합니다. 기존 클러스터는 점검 후 [자원 측정](#노드별-자원-측정)으로 이동합니다.

```yaml
all:
  children:
    k3s_servers:
      hosts:
        onprem-node-01:
          ansible_connection: local
          ansible_python_interpreter: "{{ ansible_playbook_python }}"
```

## 신규 및 기존 노드 사전 점검

```bash
uvx --python 3.12 --from 'ansible-core>=2.20,<2.21' ansible-playbook \
  -i inventories/development/hosts.local.yaml ansible/playbooks/preflight.yaml -K
```

인벤토리의 서버와 워커에서 실제 노드 이름이 중복되면 중단합니다. 신규 노드의 필수 도구, cgroup 경로, 머신 ID와 kubeadm 설치 흔적도 확인합니다. 기존 제어면은 API 버전, 노드별 Ready 상태, IngressClass와 StorageClass를 조회합니다. 인벤토리 역할과 서비스가 다르거나 서비스가 정지된 경우 중단합니다. 새 노드에서는 Linux, systemd, 아키텍처, 2 vCPU, 1900 MiB RAM, 기본 경로, 디스크 여유 공간(기본 10 GiB), 기존 설치 흔적과 TCP 80·443·6443 리스너와 로컬 Docker 공개 포트를 확인합니다. 이 수치는 서버와 워커에 공통으로 적용하는 초기 운영 기준입니다. [K3s 네트워크 요구사항](https://docs.k3s.io/installation/requirements)에 따라 노드 간 연결도 확인합니다.

## 온라인 첫 서버 설치

`k3s_servers`에 서버가 정확히 한 대 있을 때만 설치합니다. 워커가 같은 인벤토리에 있어도 설치 대상에 포함되지 않습니다. 설치와 워커 등록에는 sudo, flock, 기본 데이터 경로와 GitHub 및 이미지 레지스트리 접근이 필요합니다. 두 명령 모두 `--check`를 추가하면 설치 전 점검만 수행합니다.

```bash
uvx --python 3.12 --from 'ansible-core>=2.20,<2.21' ansible-playbook \
  -i inventories/development/hosts.local.yaml ansible/playbooks/install-k3s.yaml -K
```

설치 후 해당 노드의 machine ID와 Ready를 확인합니다. 설치와 워커 등록 플레이북은 기존 노드도 동일하게 확인한 뒤 재설치와 업그레이드를 건너뜁니다. 설치 중 실패하면 서비스와 남은 파일을 먼저 확인합니다. 기존 데이터를 자동 삭제하지 않습니다.

## 온라인 워커 등록

제어면이 Ready이면 같은 인벤토리에 워커를 추가합니다. 첫 서버 또는 `k3s_query_server`로 지정한 서버에 Ansible이 접속할 수 있어야 합니다. 예시는 새 워커 한 대만 대상으로 합니다. 모든 워커를 순차 처리하려면 `--limit onprem-node-02`를 생략합니다.

```bash
uvx --python 3.12 --from 'ansible-core>=2.20,<2.21' ansible-playbook \
  -i inventories/development/hosts.local.yaml ansible/playbooks/join-agents.yaml \
  --limit onprem-node-02 -K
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

## 기존 노드 자원 예약

[노드 인벤토리 예시](inventories/development/hosts.example.yaml)를 복사하고 각 노드에서 측정한 피크 사용량과 여유분을 기준으로 값을 정합니다. 예시 값은 권장치가 아닙니다.

- `k3s_system_reserved`에 OS와 호스트에서 실행하는 GitLab 등 서비스의 예산을 합산합니다. 해당 서비스의 실행 한도도 별도로 설정합니다.
- `k3s_kube_reserved`에는 kubelet과 컨테이너 런타임 등 Kubernetes 데몬의 예산을 지정합니다. CPU는 코어 또는 m 단위, 메모리는 정수 Mi 또는 Gi 단위로 작성합니다. 예약하지 않는 항목은 "0"으로 지정합니다.
- [K3s v1.32 이상](https://docs.k3s.io/installation/configuration#kubelet-configuration-files), systemd, 기본 kubelet 설정 디렉터리가 필요합니다. 기존 수동 예약이나 kubelet 인자는 먼저 확인하고 중복 설정을 피합니다. 관리 파일이 없는데 이미 예약된 경우 적용을 중단합니다.
- 첫 서버 또는 `k3s_query_server`가 관리자 권한으로 Node와 kubelet configz를 조회합니다.

### 노드별 자원 측정

실제 노드에 SSH로 연결하거나 해당 호스트에서 직접 실행합니다. 컨테이너 내부에서는 호스트의 cgroup이 보이지 않을 수 있습니다. 공통 인벤토리의 접속 정보와 그룹만 사용하며 예약값은 읽지 않습니다.

```bash
uvx --python 3.12 --from 'ansible-core>=2.20,<2.21' ansible-playbook \
  -i inventories/development/hosts.local.yaml ansible/playbooks/measure-resources.yaml -K
```

[resource_measurement Role 기본값](ansible/roles/resource_measurement/defaults/main.yaml)은 노드당 600초, 간격 5초, 여유율 30%입니다. 환경별로 바꾸려면 `hosts.local.yaml`의 기존 `all.vars`에 필요한 항목만 추가합니다. 아래 예시는 3분 동안 36개 구간을 측정합니다.

```yaml
all:
  vars:
    resource_measurement_duration: 180
    resource_measurement_interval: 5
    resource_measurement_headroom_percent: 30
```

같은 변수는 실행 옵션 `-e`, 개별 호스트, 노드 그룹, `all.vars`, Role 기본값 순으로 우선합니다. `--check`를 붙이면 실제 측정 없이 노드별 적용값을 확인할 수 있습니다. 기존 `measurement_duration`, `measurement_interval`, `measurement_headroom_percent`는 해당 새 변수가 지정되지 않은 경우에만 사용합니다. 인벤토리에 새 이름을 쓰면 실행 옵션에도 새 이름을 사용합니다.

서버와 워커를 Ansible의 병렬 실행 수 범위에서 동시에 측정합니다. 노드 수만큼 측정 시간이 길어지면 `--forks`를 조정합니다. 한 노드에서 실행을 시험하려면 `--limit onprem-node-01 -e resource_measurement_duration=30 -e resource_measurement_interval=5`를 추가합니다. 간격은 5초 이상, 측정 시간은 간격의 배수이며 최대 86400초입니다.

| 항목 | 측정 기준 |
|---|---|
| host | /proc/stat의 idle·iowait 제외 사용 코어 수, MemTotal − MemAvailable |
| docker | [docker stats](https://docs.docker.com/reference/cli/docker/container/stats/) 순간값의 컨테이너 합계. CLI가 없으면 미측정 |
| pods | kubepods.slice 또는 kubepods 하위 전체 |
| k3s | system.slice 아래 해당 k3s.service 또는 k3s-agent.service의 하위 프로세스 |
| system_estimate | 구간별로 호스트에서 pods와 k3s를 뺀 값과 Docker 사용량 중 큰 값 |
| swap_gib | 호스트의 사용 중인 스왑 용량 |

CPU 단위는 코어, 메모리는 GiB입니다. 각 항목에 평균, P95(오름차순에서 95% 순위 올림), 최대를 표시합니다. [cgroup](https://docs.kernel.org/admin-guide/cgroup-v2.html) v1·v2의 누적 CPU 시간 변화량과 비활성 파일 캐시를 제외한 메모리를 사용합니다. 호스트와 Docker의 캐시 집계 방식, CPU 측정 구간이 다르므로 시스템 사용량은 근삿값입니다. Docker는 호스트 사용량에 포함되며 두 값을 더하지 않습니다.

`estimates`는 system_estimate와 k3s 각각의 최대값에 기본 30%를 더하고 CPU는 100m, 메모리는 256Mi 단위로 올린 검토용 후보입니다. 여유율은 이 프로젝트에서 정한 초기값으로 `-e resource_measurement_headroom_percent=40`처럼 0~100 범위에서 조정합니다. cgroup 표본이 누락되거나 설치된 Docker CLI의 조회가 실패하거나 합계가 노드 용량 이상이면 후보를 생략합니다. `null`은 미측정 또는 계산 보류를 의미합니다.

노드마다 대표적인 작업 시간에 실행하고 결과를 Prometheus 장기 추세, 호스트 서비스 상한, 배치 실행 시점과 대조합니다. 측정 결과는 콘솔에 출력하며 인벤토리나 K3s 설정을 자동으로 수정하지 않습니다.

### 예약값 검토 및 적용

검토한 값을 각 호스트의 `k3s_system_reserved`와 `k3s_kube_reserved`에 입력합니다. 복사한 예시 수치가 남아 있지 않은지 확인합니다.

먼저 변경 없이 점검합니다. 결과의 CPU는 mCPU, 메모리는 바이트입니다. 현재 Allocatable에 기존 예약을 더하고 새 예약을 빼서 퇴거 여유분을 유지합니다. 예상치가 기존 Pod 요청 합계보다 작거나 0 이하면 중단합니다.

```bash
uvx --python 3.12 --from 'ansible-core>=2.20,<2.21' ansible-playbook \
  -i inventories/development/hosts.local.yaml ansible/playbooks/configure-nodes.yaml \
  --check --diff -K
```

점검 후 유지보수 시간에만 `--check --diff`를 제거합니다. 처음에는 `--limit onprem-node-01`처럼 인벤토리 호스트 한 대로 제한합니다. 자동 cordon이나 drain은 수행하지 않습니다. 점검 이후 새 Pod가 배치될 수 있고 단일 서버 재시작 중에는 API가 중단될 수 있습니다.

노드별로 점검하고 `/var/lib/rancher/k3s/agent/etc/kubelet.conf.d/10-resource-reservation.conf`가 바뀌면 기존 파일을 백업하고 k3s 또는 k3s-agent를 재시작합니다. Ready, 유효 예약값과 실제 Allocatable을 확인한 뒤 다음 노드로 진행합니다. 재시작이나 검증 실패 시 해당 노드의 파일 복원과 재시작을 시도하고 중단합니다. 앞서 완료된 노드는 유지됩니다. 실패 시 서비스 상태와 `sudo k3s kubectl describe node <노드명>`을 확인합니다.

[노드 자원 예약](https://kubernetes.io/docs/tasks/administer-cluster/reserve-compute-resources/)은 Pod 배치 예산을 조정합니다. 호스트 프로세스에 전용 CPU를 지정하거나 프로젝트별 ResourceQuota를 자동으로 변경하지 않습니다.

### 선택한 노드의 스토리지 준비

[인벤토리 예시](inventories/development/hosts.example.yaml)의 노드에 필요한 옵션만 지정합니다. 기본값은 모두 비활성입니다. 스토리지 준비는 K3s 설치 및 노드 등록과 독립적입니다. 먼저 디스크를 조사하고 실제 제어면에서 아래 명령으로 변경을 확인합니다. 원격 제어 시 SSH 인벤토리를 사용합니다.

```bash
cd foundation
read -rp '대상 인벤토리 노드 이름: ' node
uvx --python 3.12 --from 'ansible-core>=2.20,<2.21' ansible-playbook \
  -i inventories/development/hosts.local.yaml ansible/playbooks/prepare-storage.yaml \
  --limit "$node" --check
```

대상과 계획을 검토한 뒤 같은 명령에서 `--check`만 제거합니다. Ubuntu에서 `storage_nfs_client`는 nfs-common, `storage_iscsi_client`는 open-iscsi 설치와 iscsid 시작을 요청합니다. 체크 모드에서는 서비스 시작을 생략합니다. 옵션을 꺼도 기존 패키지나 데이터는 제거하지 않습니다.

`storage_local_volume`은 이미 마운트한 전용 로컬 파일시스템에만 사용합니다. `findmnt -o TARGET,UUID,OPTIONS`로 실제 마운트 경로와 UUID를 확인합니다. 정확한 마운트, UUID, 쓰기 가능 여부, 최소 여유 GiB를 확인한 다음 하위 `k3s-storage` 디렉터리만 준비합니다. 파티션, 포맷, fstab, K3s 설정은 변경하지 않습니다. 노드별 경로를 프로비저너에 등록하는 작업은 별도이며 재부팅 후 마운트를 먼저 검증해야 합니다.

## 변경 사항 검증

저장소 루트에서 `bash foundation/tests/check.sh`를 실행합니다. GitHub Actions와 GitLab CI도 같은 명령으로 Installer, 포트 검사, 리소스 계산 테스트와 플레이북 구문을 확인합니다. 서버에 접속하거나 설치하지 않습니다.
