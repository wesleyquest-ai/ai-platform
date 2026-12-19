# 프로젝트 스토리지 설계와 구축 순서

첫 CPU Workspace의 작업 파일을 Pod 교체 후에도 읽을 수 있게 한다. 사용자가 Workspace를 중지해도 PVC(스토리지 할당 요청)는 유지한다. PV는 PVC에 연결된 실제 저장 공간을 나타내며 StorageClass는 볼륨을 만드는 방식과 회수 정책을 지정한다.

## 1. 장비와 기존 데이터 확인

실제 K3s 제어면의 Bash에서 시작한다. 처음 두 명령 묶음은 조회만 수행한다. 현재 개발 인벤토리의 `local`은 명령을 실행한 장비를 뜻한다. 개발 컨테이너에서 실행하면 호스트의 디스크를 정확히 파악할 수 없다.

**GitOps 저장소 루트**에서 실행한다.

```bash
python3 tests/pvc/verify.py
```

Ready 노드, StorageClass, CSI 드라이버, PVC와 PV의 연결 상태, 네임스페이스별 저장 용량 및 PVC 개수 제한을 기록한다. `<none>`은 해당 필드가 없다는 뜻이다. 기존 DB의 PVC와 회수 정책을 먼저 확인한다. PVC 요청량은 실제 디스크 사용량과 다를 수 있다.

**ai-platform 저장소 루트**에서 [K3s 구축에 사용한 인벤토리](../K3s-초기-구축.md)를 확인한 다음 실행한다.

```bash
cd foundation
uvx --python 3.12 --from 'ansible-core>=2.20,<2.21' ansible-playbook \
  -i inventories/development/hosts.local.yaml ansible/playbooks/inspect-storage.yaml --check
```

노드별 장치, 마운트 위치, 여유 공간, 커널, kubelet 마운트 전파와 iSCSI·NFS 도구를 조회한다. 각 항목의 `rc`가 0인지 따로 확인한다. 명령이 없거나 서비스가 비활성 상태여도 다른 검사는 계속한다. 마운트 위치가 비어 있어도 기존 데이터나 LVM 구성 여부를 확인하기 전에는 디스크를 초기화하지 않는다.

[Ansible 준비 절차](../../foundation/README.md#선택한-노드의-스토리지-준비)에 따라 필요한 노드에서만 prepare-storage.yaml을 실행한다. 새 경로를 준비해도 기존 K3s 기본 경로는 바뀌지 않는다. 노드 등록 시 마운트와 클라이언트, 드라이버 준비가 끝난 뒤 해당 스토리지를 쓰는 워크로드를 배치한다.

## 2. 환경에 따라 선택

| 확인한 환경 | 진행 방법 | 확인할 수 있는 범위 |
|---|---|---|
| 기존 K3s와 local-path | 별도 테스트 PVC로 시작 | 동일 노드의 Pod 교체 후 보존 |
| 기존 NAS 또는 CSI | 제공자의 지원 드라이버와 접근 모드, 네트워크, 백업 정책 확인 | 다른 노드에서 같은 PVC를 연결할 수 있는지 검증 |
| 전용 디스크를 가진 스토리지 노드 3대 이상 | Longhorn 후보 검토 | 세 노드에 복제본을 분산하고 재연결 및 복구 시험 |

현재 확인된 개발 장비는 노드 한 대다. [K3s local-path](https://docs.k3s.io/add-ons/storage)는 해당 노드의 디스크에 저장한다. 노드가 고장 나면 다른 노드에서 파일을 자동으로 사용할 수 없다. 기존 데이터베이스의 PVC나 클러스터 기본 StorageClass는 변경하지 않는다.

Longhorn 적용 전에는 [설치 요구 사항](https://longhorn.io/docs/1.13.0/deploy/install/)과 [권장 구성](https://longhorn.io/docs/1.13.0/best-practices/)을 설치할 버전 기준으로 대조한다. 기존 Ubuntu 18.04 장비에서는 컨테이너 exec 오류가 관찰됐다. 커널과 런타임 호환성을 확인하고 새 노드의 디스크 경로와 장애 영역을 지정한 다음 설치 여부를 결정한다. 전용 디스크가 없는 노드에 자동으로 복제본이 배치되지 않게 한다.

## 3. PVC 보존과 할당량 검증

GitOps 저장소 루트에서 실행한다. 아래 명령은 1 GiB PVC와 Pod를 새 임시 네임스페이스에 만들고 검사 후 해당 네임스페이스와 데이터를 삭제한다. 사용할 클래스가 동적 프로비저닝을 지원하고 회수 정책이 `Delete`인지 먼저 확인한다.

```bash
read -rp 'Ready 노드 이름: ' node
python3 tests/pvc/verify.py --run-test --storage-class local-path --writer "$node" --reader "$node"
```

`PASS: same-node persistence only`와 마지막 정리 메시지를 모두 확인한다. 인터넷 연결이 없으면 노드에서 가져올 수 있는 BusyBox 호환 이미지 주소를 `--image`로 지정한다. 테스트 Pod는 exec 없이 파일을 쓰고 읽는다. 테스트 전용 한도는 PVC 1개, 요청량 합계 2 GiB다. 3 GiB 요청과 두 번째 1 GiB 요청이 각각 거절되는지 서버 측 dry-run으로 검사한다.

여러 노드에서 사용할 CSI 드라이버가 있다면 GitOps 저장소 `platform/storage/README.md`에 따라 서로 다른 두 노드를 지정한다. 첫 Pod를 종료한 다음 새 노드에서 같은 데이터를 읽는다. 이 검사는 정상적인 재연결을 다룬다. 갑작스러운 노드 장애와 동시 쓰기 검증은 별도로 진행한다.

## 4. 프로젝트 사용 전 결정할 항목

- 개인 작업 공간은 기본적으로 RWO를 검토한다. RWO는 한 노드의 여러 Pod가 접근할 수 있다. Pod 하나만 허용해야 한다면 CSI 드라이버의 ReadWriteOncePod 지원을 확인한다. 여러 노드가 동시에 쓰는 공유 디렉터리에는 RWX와 파일 잠금 검증이 필요하다. [볼륨 접근 모드](https://kubernetes.io/docs/concepts/storage/persistent-volumes/#access-modes)
- 프로젝트별 용량과 PVC 수는 실제 가용 용량, 복제본 수, 장애 복구 여유를 반영해 배정한다. 기본값은 한도 미지정이다. GitOps의 projects/README.md에 따라 storageQuota.claims와 storageQuota.requestsGi를 함께 지정할 수 있다. 테스트 한도를 기존 팀에 일괄 적용하지 않는다. 기존 PVC 수와 요청량보다 낮은 변경은 사전 검토한다. [ResourceQuota](https://kubernetes.io/docs/concepts/policy/resource-quotas/)는 PVC 요청량과 개수를 제한하며 실제 파일 사용량은 별도로 확인한다. [Kubernetes 저장소 할당량](https://kubernetes.io/docs/concepts/policy/resource-quotas/#storage-resource-quota)
- 장기 보관용 클래스의 회수 정책은 Retain으로 설계한다. PVC 삭제 후에는 관리자가 PV와 실제 데이터의 소유권을 확인해 복구하거나 폐기한다. PVC가 있는 프로젝트의 기존 삭제 차단은 유지한다.
- 백업은 클러스터와 장애 영역이 다른 위치에 보관한다. 프로젝트별 복구 시점·시간 목표를 정하고 테스트 파일의 해시를 기록한다. 별도 PVC에 복원하고 해시와 접근 권한을 대조한 뒤 복구 시간을 기록한다. DB는 일관성을 보장하는 DB별 백업 도구를 사용한다. 이 검증까지 완료한 뒤 Workspace에 연결한다.
