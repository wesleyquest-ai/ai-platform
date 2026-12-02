# Foundation

K3s를 운영할 서버의 사전 조건을 점검하고 신규 서버 한 대에 K3s를 설치합니다. `preflight.yaml`의 기존 클러스터 조회와 새 서버 사전 점검은 모두 읽기 전용입니다.

## 실행 환경

- 제어 호스트에서는 `ansible-core 2.20.x`와 Python 3.12를 사용합니다. 예제 명령은 `uv`가 설치된 환경을 기준으로 합니다. [Ansible 지원 버전](https://docs.ansible.com/projects/ansible/latest/reference_appendices/release_and_maintenance.html)
- SSH 대상 서버에는 Ansible 모듈 실행용 Python 3.9–3.14가 필요합니다. 새 서버 예제는 systemd 기반 Linux 서버와 `iproute2`, GNU `df`를 기준으로 합니다.
- 아래 명령은 `foundation/` 디렉터리에서 실행합니다.

## 기존 K3s 클러스터

K3s 서버 터미널에서 실행하면 예시 인벤토리의 `localhost`가 해당 서버를 가리킵니다. `-K`는 서버의 `sudo` 암호를 묻습니다. 서버에서 직접 실행할 때 IP나 SSH 정보는 필요 없습니다.

```bash
uvx --python 3.12 --from 'ansible-core>=2.20,<2.21' ansible-playbook \
  -i inventories/development/existing.example.yaml \
  ansible/playbooks/preflight.yaml -K
```

API 서버 버전, 등록 노드 수, IngressClass와 StorageClass 목록을 표시합니다. 노드가 없거나 하나라도 `Ready`가 아니면 실패합니다. 클래스 목록을 조회할 수 있어야 하며, 목록이 비어 있으면 공통 구성 설계에 참고할 결과로 표시합니다.

## 신규 K3s 서버 후보

테스트 VM이나 승인된 테스트 서버를 준비한 뒤 예시 인벤토리를 복사하여 주소, 포트, SSH 사용자를 변경합니다. `foundation_storage_path`에는 데이터가 올라갈 파일시스템의 **이미 존재하는 디렉터리**를 지정합니다. 경로는 호스트의 여유 공간을 확인하는 데 사용합니다.

```bash
cp inventories/development/new-node.example.yaml inventories/development/new-node.local.yaml
```

```bash
uvx --python 3.12 --from 'ansible-core>=2.20,<2.21' ansible-playbook \
  -i inventories/development/new-node.local.yaml \
  ansible/playbooks/preflight.yaml
```

OS와 아키텍처, systemd, CPU와 RAM, 기본 네트워크 경로, 디스크 여유 공간, 표준 K3s 서비스 유무, TCP 6443 리스너를 확인합니다. RAM은 K3s 서버의 2 GB 기준에 대응해 OS가 보고하는 값 1900 MiB 이상을 확인합니다. 디스크 10 GiB는 초기 검증용 기본값이며 `foundation_min_disk_gib`로 지정할 수 있습니다. 이 점검은 단일 서버 후보 기준입니다. 클러스터 외부의 방화벽과 노드 간 연결성은 별도로 검증합니다. [K3s 요구사항](https://docs.k3s.io/installation/requirements)

서버별 인벤토리는 Git에서 제외하는 `*.local.yaml`로 두고, 인증정보는 SSH 키나 SSH 에이전트로 관리합니다.

## 단일 노드 K3s 설치

테스트 VM이나 승인된 새 서버 한 대의 `new-node.local.yaml`에 `foundation_k3s_version`을 추가합니다. [K3s 릴리스](https://github.com/k3s-io/k3s/releases)에서 정확한 태그를 골라 `vX.Y.Z+k3sN` 형식의 문자열로 지정합니다. 설치에는 대상 서버의 `sudo` 권한, `flock`(`util-linux`), GitHub 및 K3s가 사용하는 컨테이너 레지스트리에 대한 네트워크 연결이 필요합니다.

설치 전에 같은 신규 서버 사전 점검을 실행합니다. K3s 기본 데이터 경로(`/var/lib/rancher/k3s`)를 사용하므로 `foundation_storage_path`는 `/var/lib`로 유지합니다. 배포 전에 기존 K3s 서비스나 표준 설치 경로가 감지되면 중단합니다. 실행 중 설치가 일부 진행된 상태에서 실패하면 대상 서버의 서비스와 파일 상태를 확인한 뒤 복구합니다.

`--check`를 붙이면 대상 서버에 접속해 사전 점검만 실행합니다. 아래 명령은 K3s를 설치하고, 노드가 한 대 등록되어 `Ready`가 될 때까지 기다립니다. `sudo` 암호가 필요한 환경에서는 `-K`를 추가합니다.

```bash
uv tool run --python 3.12 --from 'ansible-core>=2.20,<2.21' ansible-playbook \
  -i inventories/development/new-node.local.yaml \
  ansible/playbooks/install-k3s.yaml
```
