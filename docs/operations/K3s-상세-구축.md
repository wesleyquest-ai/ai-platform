# Ansible로 K3s 클러스터 처음 구축하기

인터넷에 연결된 Ubuntu/Debian 서버 두 대로 시작하는 예시입니다. **각 서버에서 1-1만 직접 실행하고, 1-2부터는 첫 서버에서만 실행합니다.** 아직 워커가 없다면 첫 서버를 먼저 설치하고 나중에 같은 클러스터에 추가할 수 있습니다.

| 장비 | 예시 내부 IP | 하는 일 |
|---|---|---|
| 첫 서버 `onprem-node-01` | `192.0.2.10` | K3s 제어면(API와 클러스터 관리)을 실행합니다. 여기서 Ansible로 두 서버를 관리합니다. |
| 워커 `onprem-node-02` | `192.0.2.11` | 첫 서버가 SSH로 접속해 K3s 에이전트를 설치합니다. 워커는 제어면에 등록한 뒤 워크로드를 실행합니다. |

아래 명령의 문서용 IP는 실제 서버 주소로 바꿉니다. 첫 서버의 Bash 터미널을 사용하세요. 아래 설정의 `ansible_connection: local`은 명령을 실행한 장비를 뜻합니다. 개발 컨테이너에서 실행하면 그 컨테이너가 설치 대상이 됩니다.

| 현재 상태 | 진행 순서 |
|---|---|
| 빈 서버 한 대 | 1 → 2 → 3 → 4 → 8 |
| 빈 서버 여러 대 | 1 → 2 → 3 → 4 → 5 → 8 |
| 이미 K3s가 설치된 서버 | 1~3에서 기존 노드명과 버전을 확인하고 4를 생략합니다. 워커를 추가할 때만 5를 진행합니다. |
| 폐쇄망 또는 여러 제어면 | [오프라인 설치](../../foundation/README.md#오프라인-설치) 또는 [제어면 고가용성 설치](../../foundation/README.md#제어면-고가용성-설치) 절차를 사용합니다. |

K3s 설치는 4단계 또는 5단계에서 끝납니다. 6~7단계는 노드별 자원 예약이 필요할 때 진행합니다. GitLab, Argo CD, 포털은 별도 배포 대상입니다.

## 1. 실행 환경 준비

### 1-1. 각 서버에서 기본 도구 확인

일반적인 Ubuntu Server에서는 아래 도구가 이미 있는 경우가 많습니다. 예를 들어 [Ubuntu 24.04 서버 클라우드 이미지의 패키지 목록](https://cloud-images.ubuntu.com/noble/current/noble-server-cloudimg-amd64.manifest)에 세 패키지가 모두 있습니다. 최소 설치나 사내 이미지라면 구성이 다를 수 있으니 먼저 확인하세요.

| 패키지 | 실제 명령 | 이 프로젝트에서 쓰는 곳 |
|---|---|---|
| `iproute2` | `ip`, `ss` | 기본 경로와 TCP 80·443·6443 사용 여부 확인 |
| `coreutils` | GNU `df` | `/var/lib`가 위치한 파일시스템의 여유 공간 확인 |
| `util-linux` | `flock` | 한 노드에서 설치가 동시에 두 번 실행되는 것을 방지 |

`GNU df`는 패키지 이름이 아닙니다. 아래에서 `df --version`에 GNU coreutils가 나오면 됩니다. **`flock`은 실제 설치 때만 실행**하므로 `--check` 전에 직접 확인합니다.

```bash
sudo -v
ps -p 1 -o comm=
uname -m
python3 --version
command -v ip ss df flock
df --version | head -n 1
flock --version
```

- `sudo -v`가 성공하고 PID 1이 `systemd`, CPU 아키텍처가 `x86_64` 또는 `aarch64`인지 확인합니다. sudo 권한이 없다면 관리자에게 계정 설정을 요청합니다.
- 워커의 Python은 3.9~3.14여야 합니다. 첫 서버에서는 1-2에서 uv가 준비한 Python 3.12로 Ansible을 실행합니다.
- 명령 경로가 네 줄 모두 나오고 버전도 정상이라면 아래 패키지 설치는 건너뜁니다. Docker는 필요하지 않습니다.

도구가 빠져 있으면 **해당 서버에서만** 설치한 뒤 위 명령을 다시 실행합니다.

```bash
sudo apt-get update
sudo apt-get install -y python3 iproute2 coreutils util-linux curl ca-certificates
```

이제 각 서버의 이름과 내부 IP를 기록하고 신규 노드의 자원을 확인합니다.

```bash
hostname -s
ip -br -4 addr
ip route show default
ip -6 route show default
nproc
awk '/MemTotal/ {print int($2/1024), "MiB"}' /proc/meminfo
df -h /var/lib
ss -H -ltn '( sport = :80 or sport = :443 or sport = :6443 )'
```

[신규 노드 사전 점검](../../foundation/ansible/playbooks/preflight/new-server.yaml)은 **워커도** 최소 2 vCPU, OS가 인식한 RAM 1900 MiB, 기본 여유 공간 10 GiB를 요구합니다. IPv4 또는 IPv6 중 하나에는 기본 경로가 있어야 합니다. 빈 서버에서 마지막 명령은 출력이 없어야 정상입니다. 기존 제어면은 이미 6443을 사용할 수 있습니다. 신규 노드에서는 [Traefik과 ServiceLB](https://docs.k3s.io/networking/networking-services)가 사용할 80·443도 확인합니다. [Docker 공개 포트](https://docs.docker.com/engine/network/port-publishing/)는 ss에서 보이지 않을 수 있어 사전 점검에서 기본 Docker 소켓도 조회합니다. [공유 서버와 포트 확인](../매뉴얼/로컬-설치.md#1-서버와-저장소-준비)을 참고하세요.

### 1-2. 첫 서버에서 Ansible 준비

기본 예제에서는 첫 서버에만 이 저장소와 uv를 준비합니다. 워커에는 uv를 설치하지 않습니다. 모든 신규 노드의 포트 점검은 /usr/bin/python3으로 실행합니다. [uv 없이 설치하는 방법](../매뉴얼/로컬-설치.md#1-서버와-저장소-준비)도 사용할 수 있습니다. `git`, `curl`, SSH 클라이언트가 없다면 먼저 설치합니다.

```bash
sudo apt-get update
sudo apt-get install -y git curl ca-certificates openssh-client
```

기본 예제에는 [uv](https://docs.astral.sh/uv/getting-started/installation/)가 필요합니다. `uvx --version`이 성공하면 아래 두 줄을 건너뜁니다.

```bash
curl -LsSf https://astral.sh/uv/install.sh | sh
export PATH="$HOME/.local/bin:$PATH"
```

저장소가 없다면 첫 서버에서 아래 주소를 실제 Git 주소로 바꿔 내려받습니다. 이미 있다면 기존 저장소 루트로 이동합니다.

```bash
git clone '저장소의-Git-주소' ai-platform
cd ai-platform
```

이후 같은 터미널의 `foundation/`에 머무릅니다. uvx가 Ansible 실행용 Python 3.12와 ansible-core를 준비합니다.

```bash
cd foundation
uvx --python 3.12 --from 'ansible-core>=2.20,<2.21' ansible-playbook --version
```

기존 K3s 서버라면 다음 명령으로 실제 버전과 노드명을 먼저 확인합니다.

```bash
sudo k3s --version
sudo k3s kubectl get nodes -o wide
```

## 2. 공통 인벤토리 작성

인벤토리는 Ansible이 어느 서버에 어떤 방식으로 접속할지 정하는 파일입니다. **첫 서버에서 한 번만** 만듭니다.

```bash
cp -n inventories/development/hosts.example.yaml inventories/development/hosts.local.yaml
vi inventories/development/hosts.local.yaml
```

`cp -n`은 기존 설정을 보존합니다. 처음 만든 파일이라면 내용을 아래 YAML 전체로 교체하고 주소와 계정을 수정합니다. 기존 파일이라면 필요한 항목만 수정합니다. `hosts.local.yaml`은 Git에서 제외됩니다. SSH 암호와 K3s 토큰을 적지 않습니다.

```yaml
all:
  vars:
    foundation_k3s_version: "v1.37.3+k3s1"
    foundation_min_disk_gib: 10
    k3s_server_host: 192.0.2.10
    resource_measurement_duration: 600
    resource_measurement_interval: 5
    resource_measurement_headroom_percent: 30
  children:
    k3s_servers:
      hosts:
        onprem-node-01:
          ansible_connection: local
          ansible_python_interpreter: "{{ ansible_playbook_python }}"
    k3s_agents:
      hosts:
        onprem-node-02:
          ansible_host: 192.0.2.11
          ansible_user: ubuntu
          ansible_port: 22
```

- **한 대로 시작하면** `k3s_agents:`부터 끝까지 삭제합니다. `k3s_server_host`도 생략할 수 있습니다.
- `onprem-node-01`과 `onprem-node-02`를 실제 노드명으로 바꿉니다. 영문 소문자, 숫자, 하이픈으로 63자 이내로 작성하고 처음과 끝에는 하이픈을 쓰지 않습니다. 신규 설치 시 이 이름으로 Kubernetes에 등록합니다. 기존 서버는 `kubectl get nodes`에 나온 이름을 그대로 사용합니다.
- 신규 설치 버전은 [K3s 릴리스](https://github.com/k3s-io/k3s/releases)에서 설치 가능한 정확한 태그를 확인해 지정합니다. 예시 버전은 저장소 예시와 같습니다. 자원 예약은 K3s v1.32 이상에서 지원합니다. 기존 클러스터에 워커를 추가할 때는 제어면과 버전을 일치시킵니다.
- `k3s_server_host`는 워커에서 접근할 수 있는 제어면 IPv4 또는 DNS 이름입니다. `https://`와 포트는 생략합니다. `ansible_host`는 첫 서버에서 SSH로 접속할 워커의 주소입니다.
- 워커가 여러 대면 `onprem-node-02` 블록을 복사해 각 노드의 이름과 접속 정보를 바꿉니다. 복제한 VM은 machine ID도 달라야 합니다.

### 워커가 있을 때만 접속 확인

첫 서버에서 각 워커로 접속합니다. 아래 계정과 주소는 인벤토리에 적은 값으로 바꿉니다. 워커에 SSH 서버가 실행 중이어야 합니다. 처음 접속하면 워커의 SSH 호스트 키 지문과 화면에 표시된 지문을 대조한 뒤 승인합니다.

```bash
ssh -t -p 22 ubuntu@192.0.2.11 'hostname -s && sudo -v'
ssh -o BatchMode=yes -p 22 ubuntu@192.0.2.11 'python3 --version'
```

첫 명령은 워커 이름과 sudo 권한을 확인합니다. 두 번째는 암호 입력 없이 접속되는지 확인합니다. `Permission denied`가 나오면 계정과 SSH 키를 확인합니다. 암호 로그인이 허용된 워커라면 첫 서버에서 `ssh-copy-id -p 22 ubuntu@192.0.2.11`으로 기존 공개 키를 등록할 수 있습니다.

[기본 K3s 통신 요건](https://docs.k3s.io/installation/requirements#networking)에 맞춰 방화벽도 확인합니다.

| 출발 → 도착 | 포트 | 용도 |
|---|---|---|
| 첫 서버 → 워커 | TCP 22 또는 설정한 SSH 포트 | Ansible 작업 |
| 워커 → 첫 서버 | TCP 6443 | 제어면 설치 후 워커 등록과 API 통신 |
| 모든 노드 간 양방향 | UDP 8472 | 기본 Flannel VXLAN 통신. 클러스터 내부에서만 허용 |
| 모든 노드 간 양방향 | TCP 10250 | 기본 Metrics Server의 kubelet 지표 수집 |

각 노드가 설치 스크립트와 바이너리, 컨테이너 이미지를 직접 내려받습니다. 첫 서버만 인터넷에 연결되어 있다면 워커는 [오프라인 설치](../../foundation/README.md#오프라인-설치)를 참고합니다.

## 3. 대상 확인과 사전 점검

`-K`는 sudo 암호를 묻습니다. 모든 대상에서 암호 없는 sudo가 가능하면 생략합니다. 노드마다 sudo 암호가 다르면 호스트별 Ansible Vault 설정 등을 준비합니다.

```bash
uvx --python 3.12 --from 'ansible-core>=2.20,<2.21' ansible-inventory \
  -i inventories/development/hosts.local.yaml --graph
```

그룹별 노드 이름과 수가 맞으면 다음 명령으로 실제 접속과 서버 상태를 확인합니다.

```bash
uvx --python 3.12 --from 'ansible-core>=2.20,<2.21' ansible-playbook \
  -i inventories/development/hosts.local.yaml ansible/playbooks/preflight.yaml -K
```

`k3s_servers` 아래에 첫 서버 한 대, `k3s_agents` 아래에 준비한 워커만 있는지 확인합니다. 각 단계에서 대상 호스트가 실제로 표시되고 `PLAY RECAP`의 `failed=0`, `unreachable=0`을 확인한 뒤 계속합니다. `no hosts matched`는 대상이 없어서 작업을 건너뛴 상태입니다.

기존 서비스가 정지되어 있거나 설치 흔적만 남아 있으면 중단합니다. 기존 데이터 디렉터리를 삭제하기 전에 설치 상태와 로그를 확인합니다.

## 4. 첫 제어면 설치

첫 명령은 설치 전에 조건을 확인합니다. 통과하면 두 번째 명령으로 설치합니다. 인벤토리에 워커가 있어도 제어면 한 대만 설치합니다.

```bash
uvx --python 3.12 --from 'ansible-core>=2.20,<2.21' ansible-playbook \
  -i inventories/development/hosts.local.yaml ansible/playbooks/install-k3s.yaml --check -K
```

대상 노드가 표시되고 점검이 성공하면 실제 설치를 실행합니다.

```bash
uvx --python 3.12 --from 'ansible-core>=2.20,<2.21' ansible-playbook \
  -i inventories/development/hosts.local.yaml ansible/playbooks/install-k3s.yaml -K

sudo k3s kubectl get nodes -o wide
sudo k3s kubectl get pods -A
```

제어면이 `Ready`가 된 뒤 다음 단계로 이동합니다. 초기 설치 Job은 완료되면 `Completed`로 표시될 수 있습니다. 별도 kubeconfig 복사 없이 K3s 내장 kubectl을 사용합니다.

## 5. 워커 등록

제어면이 준비된 후 실행합니다. 기존 클러스터라면 2단계의 인벤토리에 새 워커를 추가하고 3단계를 먼저 실행합니다.

```bash
uvx --python 3.12 --from 'ansible-core>=2.20,<2.21' ansible-playbook \
  -i inventories/development/hosts.local.yaml ansible/playbooks/join-agents.yaml --check -K
```

대상 노드가 표시되고 점검이 성공하면 실제 설치를 실행합니다.

```bash
uvx --python 3.12 --from 'ansible-core>=2.20,<2.21' ansible-playbook \
  -i inventories/development/hosts.local.yaml ansible/playbooks/join-agents.yaml -K

sudo k3s kubectl get nodes -o wide
```

특정 워커만 등록하려면 두 Ansible 명령에 `--limit onprem-node-02`를 추가합니다. 등록 토큰은 실제 설치 시 제어면에서 읽어 워커로 전달합니다. [토큰 관리 안내](../../foundation/README.md#온라인-워커-등록)를 확인하세요. 모든 대상 노드가 `Ready`여야 합니다.

**여기까지 모든 노드가 Ready이면 설치가 끝났습니다.** 자원 예약이 필요 없다면 바로 8단계로 이동합니다.

## 6. (선택) 노드별 자원 측정

먼저 `--check`로 노드별 측정 시간, 간격, 여유율을 확인한 뒤 측정합니다.

```bash
uvx --python 3.12 --from 'ansible-core>=2.20,<2.21' ansible-playbook \
  -i inventories/development/hosts.local.yaml ansible/playbooks/measure-resources.yaml --check -K

uvx --python 3.12 --from 'ansible-core>=2.20,<2.21' ansible-playbook \
  -i inventories/development/hosts.local.yaml ansible/playbooks/measure-resources.yaml -K
```

기본 10분 동안 5초 간격으로 120개 구간을 측정합니다. 실행만 시험하려면 두 번째 명령에 `-e resource_measurement_duration=30`을 추가합니다. Docker가 없으면 해당 항목만 미측정으로 표시합니다.

노드별 `estimates`에서 `k3s_system_reserved`와 `k3s_kube_reserved`를 확인합니다. `null`이면 `notes`에서 원인을 확인하고 7단계 적용을 보류합니다. 새 서버의 유휴 시간 측정값은 실제 부하를 반영하지 못합니다. GitLab 등 호스트 서비스를 추가한다면 서비스 한도와 예상 부하를 검토하고 대표 작업 시간에 다시 측정합니다.

## 7. (선택) 예약값 검토 및 적용

`vi inventories/development/hosts.local.yaml`로 파일을 다시 엽니다. 대상 호스트마다 기존 접속 정보를 유지하고 아래처럼 **해당 호스트 키 아래**에 두 예약값을 추가합니다. 아래는 들여쓰기 예시이며 값은 노드별 검토 결과로 교체합니다.

```yaml
        onprem-node-02:
          ansible_host: 192.0.2.11
          ansible_user: ubuntu
          ansible_port: 22
          k3s_system_reserved: {cpu: "1", memory: "2Gi"}
          k3s_kube_reserved: {cpu: "500m", memory: "1Gi"}
```

먼저 전체 대상의 변경 계획을 확인합니다. 일부 노드만 설정했다면 해당 노드로 `--limit`을 지정합니다.

```bash
uvx --python 3.12 --from 'ansible-core>=2.20,<2.21' ansible-playbook \
  -i inventories/development/hosts.local.yaml ansible/playbooks/configure-nodes.yaml --check --diff -K
```

`projected`는 예상 할당 가능량, `requests`는 배치된 Pod의 요청 합계입니다. 출력 단위는 mCPU와 바이트입니다. 예상량과 기존 요청, 신규 워크로드 여유분을 확인합니다.

**실제 적용 시 설정이 변경된 노드의 K3s 서비스가 재시작됩니다.** 자동 drain은 수행하지 않습니다. 제어면이 한 대면 API가 일시 중단될 수 있으므로 유지보수 시간에 적용합니다. 아래 명령은 워커 한 대에 먼저 적용합니다. 단일 서버는 `onprem-node-02` 대신 첫 서버 이름을 넣습니다.

```bash
uvx --python 3.12 --from 'ansible-core>=2.20,<2.21' ansible-playbook \
  -i inventories/development/hosts.local.yaml ansible/playbooks/configure-nodes.yaml --limit onprem-node-02 -K

sudo k3s kubectl get nodes
```

해당 노드가 `Ready`이고 예상한 할당 가능량이 반영됐는지 확인합니다. 나머지 노드는 같은 명령에서 `--limit` 대상을 한 대씩 바꿔 적용합니다. 전체 인벤토리의 예약값을 검토했다면 `--limit onprem-node-02`를 생략해 순차 적용할 수 있습니다.

## 8. 최종 확인 및 GitOps 인계

```bash
sudo k3s kubectl get nodes -o wide
sudo k3s kubectl get nodes -o custom-columns='NODE:.metadata.name,CPU:.status.capacity.cpu,POD_CPU:.status.allocatable.cpu,MEMORY:.status.capacity.memory,POD_MEMORY:.status.allocatable.memory'
sudo k3s kubectl get pods -A
sudo k3s kubectl get ingressclass,storageclass

uvx --python 3.12 --from 'ansible-core>=2.20,<2.21' ansible-playbook \
  -i inventories/development/hosts.local.yaml ansible/playbooks/preflight.yaml -K
```

등록한 노드 수, 전체 노드 Ready, 노드별 Capacity와 Allocatable, 시스템 Pod 상태를 확인합니다. 예약을 적용했다면 7단계 예상량과 실제 Allocatable을 단위를 맞춰 비교합니다.

실패한 노드에서 제어면은 `sudo journalctl -u k3s -n 100 --no-pager`, 워커는 `sudo journalctl -u k3s-agent -n 100 --no-pager`로 원인을 확인합니다. 로그를 공유하기 전에 인증정보를 가립니다.

이후 별도 `gitops` 저장소의 `README.md`에서 **새 K3s 클러스터 최초 설치**를 진행합니다. Argo CD 초기 구성, 프로젝트 정책과 모니터링, Keycloak, 포털 순서입니다.
