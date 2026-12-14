# Ansible로 K3s 클러스터 처음 구축하기

인터넷에 연결된 Linux 서버 한 대를 제어면으로 설치하고, 필요하면 워커를 추가합니다. 모든 명령은 **첫 제어면 서버의 Bash 터미널**에서 실행합니다. 워커 작업은 Ansible이 SSH로 수행합니다. `ansible_connection: local`은 명령을 실행하는 장비를 가리키므로 개발 컨테이너에서 이 예시를 그대로 실행하지 마세요.

| 현재 상태 | 진행 순서 |
|---|---|
| 빈 서버 한 대 | 1 → 2 → 3 → 4 → 6 → 7 → 8 |
| 빈 서버 여러 대 | 1부터 8까지 순서대로 진행 |
| 이미 K3s가 설치된 서버 | 1~3에서 기존 노드명과 버전을 확인하고 4를 생략합니다. 워커를 추가할 때만 5를 진행합니다. |
| 폐쇄망 또는 여러 제어면 | [오프라인 설치](README.md#오프라인-설치) 또는 [제어면 고가용성 설치](README.md#제어면-고가용성-설치) 절차를 사용합니다. |

K3s 설치는 4단계 또는 5단계에서 끝납니다. 6~7단계는 노드별 자원 예약이 필요할 때 진행합니다. GitLab, Argo CD, 포털은 별도 배포 대상입니다.

## 1. 실행 환경 준비

각 서버에 systemd, sudo, Python 3.9~3.14, iproute2, GNU df, flock이 필요합니다. 현재 사전 점검은 노드당 최소 2 vCPU, OS가 인식하는 RAM 1900 MiB, 기본 디스크 여유 10 GiB를 확인합니다. Docker는 선택 사항입니다.

Ubuntu 또는 Debian에서 필요한 도구가 없으면 각 서버에서 설치합니다.

```bash
sudo apt-get update
sudo apt-get install -y python3 iproute2 coreutils util-linux curl ca-certificates
```

첫 서버에는 [uv](https://docs.astral.sh/uv/getting-started/installation/)가 필요합니다. 설치되어 있으면 아래 두 줄을 건너뜁니다.

```bash
curl -LsSf https://astral.sh/uv/install.sh | sh
export PATH="$HOME/.local/bin:$PATH"
```

`ai-platform` 저장소 루트에서 시작합니다. 이후 같은 터미널의 `foundation/`에 머무릅니다. uvx가 Ansible 실행용 Python 3.12와 ansible-core를 준비합니다.

```bash
cd foundation
uvx --python 3.12 --from 'ansible-core>=2.20,<2.21' ansible-playbook --version
hostname -s
ip -br -4 addr
```

기존 K3s 서버라면 다음 명령으로 실제 버전과 노드명을 먼저 확인합니다.

```bash
sudo k3s --version
sudo k3s kubectl get nodes -o wide
```

## 2. 공통 인벤토리 작성

```bash
cp -n inventories/development/hosts.example.yaml inventories/development/hosts.local.yaml
vi inventories/development/hosts.local.yaml
```

`cp -n`은 기존 설정을 보존합니다. 새 파일을 아래 예시처럼 편집합니다. `hosts.local.yaml`은 Git에서 제외됩니다. SSH 암호와 K3s 토큰을 적지 않습니다.

```yaml
all:
  vars:
    foundation_k3s_version: "v1.37.3+k3s1"
    foundation_min_disk_gib: 10
    k3s_server_host: 10.100.0.2
    resource_measurement_duration: 600
    resource_measurement_interval: 5
    resource_measurement_headroom_percent: 30
  children:
    k3s_servers:
      hosts:
        node-01:
          ansible_connection: local
          ansible_python_interpreter: "{{ ansible_playbook_python }}"
    k3s_agents:
      hosts:
        node-02:
          ansible_host: 10.100.0.3
          ansible_user: ubuntu
          ansible_port: 22
```

- **한 대로 시작하면** `k3s_agents:`부터 끝까지 삭제합니다. `k3s_server_host`도 생략할 수 있습니다.
- `node-01`과 `node-02`를 실제 노드명으로 바꿉니다. 신규 설치 시 이 이름으로 Kubernetes에 등록합니다. 기존 서버는 `kubectl get nodes`에 나온 이름을 그대로 사용합니다.
- 신규 설치 버전은 [K3s 릴리스](https://github.com/k3s-io/k3s/releases)에서 설치 가능한 정확한 태그를 확인해 지정합니다. 예시 버전은 저장소 예시와 같습니다. 자원 예약은 K3s v1.32 이상에서 지원합니다. 기존 클러스터에 워커를 추가할 때는 제어면과 버전을 일치시킵니다.
- `k3s_server_host`는 워커에서 접근할 수 있는 제어면 IPv4 또는 DNS 이름입니다. `https://`와 포트는 생략합니다. `ansible_host`는 첫 서버에서 SSH로 접속할 워커의 주소입니다.
- 워커가 여러 대면 `node-02` 블록을 복사해 각 노드의 이름과 접속 정보를 바꿉니다. 복제한 VM은 machine ID도 달라야 합니다.

워커가 있으면 SSH 키 접속과 sudo 권한을 확인합니다. 아래 주소와 계정은 실제 값으로 바꿉니다. 워커에서 제어면 TCP 6443, 노드 간 기본 Flannel VXLAN UDP 8472 등 [K3s 통신 요건](https://docs.k3s.io/installation/requirements)을 확인합니다. UDP 8472는 클러스터 노드 사이에서만 허용합니다.

```bash
ssh -t -p 22 ubuntu@10.100.0.3 'hostname -s && sudo -v'
```

## 3. 대상 확인과 사전 점검

`-K`는 sudo 암호를 묻습니다. 모든 대상에서 암호 없는 sudo가 가능하면 생략합니다. 노드마다 sudo 암호가 다르면 호스트별 Ansible Vault 설정 등을 준비합니다.

```bash
uvx --python 3.12 --from 'ansible-core>=2.20,<2.21' ansible-inventory \
  -i inventories/development/hosts.local.yaml --graph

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

uvx --python 3.12 --from 'ansible-core>=2.20,<2.21' ansible-playbook \
  -i inventories/development/hosts.local.yaml ansible/playbooks/join-agents.yaml -K

sudo k3s kubectl get nodes -o wide
```

특정 워커만 등록하려면 두 Ansible 명령에 `--limit node-02`를 추가합니다. 등록 토큰은 실제 설치 시 제어면에서 읽어 워커로 전달합니다. [토큰 관리 안내](README.md#온라인-워커-등록)를 확인하세요. 모든 대상 노드가 `Ready`여야 합니다.

## 6. 노드별 자원 측정

먼저 `--check`로 노드별 측정 시간, 간격, 여유율을 확인한 뒤 측정합니다.

```bash
uvx --python 3.12 --from 'ansible-core>=2.20,<2.21' ansible-playbook \
  -i inventories/development/hosts.local.yaml ansible/playbooks/measure-resources.yaml --check -K

uvx --python 3.12 --from 'ansible-core>=2.20,<2.21' ansible-playbook \
  -i inventories/development/hosts.local.yaml ansible/playbooks/measure-resources.yaml -K
```

기본 10분 동안 5초 간격으로 120개 구간을 측정합니다. 실행만 시험하려면 두 번째 명령에 `-e resource_measurement_duration=30`을 추가합니다. Docker가 없으면 해당 항목만 미측정으로 표시합니다.

노드별 `estimates`에서 `k3s_system_reserved`와 `k3s_kube_reserved`를 확인합니다. `null`이면 `notes`에서 원인을 확인하고 7단계 적용을 보류합니다. 새 서버의 유휴 시간 측정값은 실제 부하를 반영하지 못합니다. GitLab 등 호스트 서비스를 추가한다면 서비스 한도와 예상 부하를 검토하고 대표 작업 시간에 다시 측정합니다.

## 7. 예약값 검토 및 적용

`vi inventories/development/hosts.local.yaml`로 파일을 다시 엽니다. 대상 호스트마다 기존 접속 정보를 유지하고 아래처럼 **해당 호스트 키 아래**에 두 예약값을 추가합니다. 아래는 들여쓰기 예시이며 값은 노드별 검토 결과로 교체합니다.

```yaml
        node-02:
          ansible_host: 10.100.0.3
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

**실제 적용 시 설정이 변경된 노드의 K3s 서비스가 재시작됩니다.** 자동 drain은 수행하지 않습니다. 제어면이 한 대면 API가 일시 중단될 수 있으므로 유지보수 시간에 적용합니다. 아래 명령은 워커 한 대에 먼저 적용합니다. 단일 서버는 `node-02` 대신 첫 서버 이름을 넣습니다.

```bash
uvx --python 3.12 --from 'ansible-core>=2.20,<2.21' ansible-playbook \
  -i inventories/development/hosts.local.yaml ansible/playbooks/configure-nodes.yaml --limit node-02 -K

sudo k3s kubectl get nodes
```

해당 노드가 `Ready`이고 예상한 할당 가능량이 반영됐는지 확인합니다. 나머지 노드는 같은 명령에서 `--limit` 대상을 한 대씩 바꿔 적용합니다. 전체 인벤토리의 예약값을 검토했다면 `--limit node-02`를 생략해 순차 적용할 수 있습니다.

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
