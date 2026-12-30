# 관리형 NFS 이전

## 초기화된 단일 서버에서 onprem 경로를 main으로 이전

이 절차는 기존 관리형 NFS 경로의 projects와 workspaces가 비어 있고 서버 자체에만 세 경로를 내보내는 경우에 한한다. 기존 프로젝트가 있으면 실행하지 않는다. 공유 데이터와 숨김 파일은 보존한다.

1. 신규 프로젝트 생성과 배포를 멈추고 monitoring의 자동 동기화를 중지한다. nfs-usage만 0개로 축소하고 마운트와 접속이 사라졌는지 확인한다. 기존 설정과 PV/PVC, StorageClass 정의를 보관한다.
2. 서버의 수정된 GitOps 루트에서 실제 루트 경로와 NFS IPv4를 지정한다. 첫 명령은 조회 전용이다. 기존 export 옵션, 관리 표식, 클라이언트, 대상 충돌과 사용 중인 PVC를 검사한다.

```bash
sudo /usr/bin/python3 -I clusters/main/scripts/rename-nfs-root.py "${NFS_ROOT:?}" "${NFS_SERVER:?}"
sudo /usr/bin/python3 -I clusters/main/scripts/rename-nfs-root.py "$NFS_ROOT" "$NFS_SERVER" --apply
sudo exportfs -v
```

3. 적용 시 /var/backups/platform-nfs-* 아래에 기존 디렉터리와 export 파일을 저장한다. 같은 파일시스템에서 디렉터리를 이동하고 세 export만 교체한다. 오류가 발생하면 원상 복구를 시도한다. 예기치 못한 중단이나 복구 실패 시 두 경로와 export 상태를 확인한 후 백업으로 복구한다. 기존 데이터를 덮어쓰지 않는다.
4. 서버에서 main 경로 3개를 확인한 뒤 새 GitOps 설정을 배포한다. 별도 릴리스 작업 트리와 Argo CD가 읽는 main 브랜치가 모두 새 설정인지 확인한다. 자동 동기화는 아직 끈 상태로 둔다.
5. 사용하는 동적 PV 및 PVC가 없을 때만 nfs-project와 nfs-workspace를 새 렌더링으로 교체한다. monitoring의 읽기 전용 nfs-usage PVC 3개와 해당 Retain PV 3개만 재생성한다. 기존 project-lab-shared는 별도 검토 전까지 Released 상태로 두며 같은 프로젝트 ID를 재사용하지 않는다. Prometheus PVC를 삭제하지 않는다.
6. monitoring을 수동 동기화하고 PV와 StorageClass 경로, 수집기 1개 기동 및 읽기 전용 마운트를 확인한다. 기존 자동 동기화 설정을 복원한다. 실패 시 신규 쓰기를 차단하고 서버와 GitOps 및 관련 볼륨 참조를 같은 경로로 맞춘 뒤 재개한다.

### 기존 모니터링 볼륨 교체

5단계에서 기존 정의 백업을 확인하고, 프로젝트와 워크스페이스 생성은 계속 중지한다. 수정한 스크립트가 있는 GitOps 작업 디렉터리에서 실행한다. PLATFORM_GITOPS는 배포할 main 커밋의 릴리스 작업 트리다. 먼저 Argo CD monitoring을 새로 고쳐 Git 리비전이 일치하는지 확인한다.

```bash
revision=$(git -C "${PLATFORM_GITOPS:?}" rev-parse HEAD)
python3 clusters/main/scripts/rebind-nfs.py "$revision"
python3 clusters/main/scripts/rebind-nfs.py "$revision" --apply
```

미리보기가 중단되면 Expected Git, Sources, Resolved, Sync, Conditions를 확인한다. monitoring의 NFS 소스와 같은 위치에 있는 해석된 Git 커밋이 릴리스와 일치해야 한다. Unknown 상태에서 모든 조건이 기존 nfs-usage-projects, nfs-usage-workspaces, nfs-usage-shared 중 하나의 spec.persistentVolumeSource 변경 불가를 표시하는 ComparisonError일 때만 예외를 허용한다. 기존 경로, Retain 정책, 읽기 전용 CSI, PVC 연결과 리비전 검사는 계속 수행한다. 다른 오류가 있으면 중단한다. 교체 후 monitoring을 hard refresh하고 해당 오류가 사라졌는지 확인한 뒤 수동 동기화한다. 리비전 검사를 우회하거나 강제 동기화하지 않는다.

기본 실행은 조회 전용이다. 적용은 사용하지 않는 두 StorageClass를 교체하고 기존 nfs-usage 전용 PVC와 Retain PV 3쌍을 제거한다. 리소스 변경이나 오류로 중단되면 원인을 확인한 뒤 동기화 전에 미리보기부터 반복한다. PASS 후 monitoring을 Prune 없이 동기화해야 새 PV와 PVC가 생성된다. 정상 기동과 마운트 확인 전에는 자동 동기화를 복원하지 않는다.
