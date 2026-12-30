# 기존 포털과 Airflow 개발·운영 초기화

[설치 매뉴얼](README.md) · [플랫폼 운영](플랫폼-운영.md)

**이 문서의 `portal-dev`는 이전 공용 포털이다.** 별도의 개발 포털을 이미 운영하거나 대상이 다른 경우 삭제 명령을 실행하지 않는다.

기존 포털과 두 Airflow DB, 실행 기록, 로그, project-lab 개발·운영 리소스를 폐기하고 빈 환경을 설치하는 절차다. **삭제 후에는 기존 DB를 복구할 수 없을 수 있다.** 기존 데이터를 유지해야 하면 중단하고 이관 계획을 수립한다. 이 절차는 전용 PostgreSQL에서 빈 공용 DB로 처음 전환할 때만 적용한다.

K3s, Argo CD, Keycloak 사용자와 그룹, 모니터링, 사이트 CA, 공용 NFS 서버와 공유 디렉터리는 유지한다. Git 기록과 별도 DAG 소스 저장소, 외부 로그 저장소는 삭제하지 않는다. 초기화 후 개발 Airflow에는 기본 수동 점검 DAG인 platform-smoke만 남긴다.


## 1. 중단 전 준비

첫 K3s 서버의 GitOps 루트에서 실행한다. 사전 점검 파일은 단독 실행도 가능하다.

```bash
bash clusters/main/scripts/portal/check-reset.sh
```

- 대상 Namespace 안에 다른 업무나 보존할 PVC가 있는지 확인한다. [Delete 정책](https://kubernetes.io/docs/concepts/storage/persistent-volumes/#reclaiming)은 PVC 삭제 시 실제 데이터도 삭제할 수 있다. Retain 볼륨과 외부 NFS 파일은 남을 수 있다. project-lab의 기존 공유 PV와 NAS 경로를 확인하기 전까지 같은 ID를 재사용하지 않는다.
- 신규 Portal 이미지 두 개를 빌드해 레지스트리에 발행한다. 새 오버레이의 두 이미지 태그를 이 빌드로 갱신하고 설치 API 10를 사용하는지 확인한다. 실제 GitOps main과 로컬 리비전이 다르면 먼저 변경을 대조한다. 클러스터의 사이트 설정, 도메인, 기존 CA 경로를 유지한다.
- portal-dev의 배포 자격 증명은 기존 운영 비밀 저장소에서 재등록할 수 있는지 확인한다. 대상은 delivery.yaml의 pullSecret과 writerSecret, portal-oidc, workspace-pull, portal-release 및 공용 레지스트리 설정이다. 기존 DB, Redis, 프로젝트별 레지스트리, 파이프라인 Secret은 복원하지 않는다.
- 외부 DNS에 airflow.dev와 airflow 호스트를 추가하고 기존 Ingress IP를 지정한다. 현재 접속 주소와 새 주소의 인증서 전환 시각을 공지한다.

## 2. 자동 배포 정지와 빈 GitOps 반영

### 기존 15개 앱의 자동 동기화 중지

이전 공용 포털과 project-lab을 운영하던 첫 서버에서만 사용한다. CI와 포털의 변경 요청을 멈춘다. GitOps 루트에서 자동 동기화를 변경하기 전 argocd Namespace의 Application과 AppProject 전체 목록을 각각 `applications.yaml`, `appprojects.yaml`로 저장한 개인 백업 디렉터리를 사용한다.

최초 실행 시 한 번만 백업한다. 두 명령이 모두 성공해야 한다. 재개할 때는 최초 백업 디렉터리를 `backup_root`로 다시 지정한다.

```bash
umask 077
backup_root=$(mktemp -d "$HOME/platform-migration-XXXXXXXX") &&
sudo k3s kubectl -n argocd get applications.argoproj.io -o yaml > "$backup_root/applications.yaml" &&
sudo k3s kubectl -n argocd get appprojects.argoproj.io -o yaml > "$backup_root/appprojects.yaml" &&
printf '%s\n' "$backup_root"
```

미리보기에서 대상과 백업을 확인한다.

```bash
python3 clusters/main/scripts/portal/pause-reset.py "${backup_root:?}"
```

최초 미리보기에서 대상 12개를 확인하고 아래 명령을 실행한다. 기존 수동 앱 3개는 유지한다.

```bash
python3 clusters/main/scripts/portal/pause-reset.py "${backup_root:?}" --apply
```

[자동 동기화](https://argo-cd.readthedocs.io/en/stable/user-guide/auto_sync/)만 해제한다. 앱별 변경은 순차적이다. 중간에 실패하면 Git 반영을 보류하고 원인을 확인한다. 같은 원본 백업으로 다시 미리보기를 실행하면 남은 대상만 표시한다. 수동 동기화와 외부 배포는 별도로 통제한다. 이 단계는 Git 리비전을 고정하지 않는다.

적용 후 같은 백업으로 `--apply` 없이 다시 검사한다. 하위 앱의 자동 동기화가 꺼지면 onprem-services와 onprem-project-policies가 OutOfSync로 표시될 수 있다. 검사기는 기존 백업과 비교해 중지한 하위 Application만 차이가 있는지 확인한다. 이때 상위 앱을 수동 동기화하면 자동 동기화 설정이 복원될 수 있다. 다른 리소스 변경이나 검사 오류가 있으면 Git 반영을 보류한다.

### 기존 Git 리비전 고정

자동 동기화 중지 검증 후 실행한다. 최초 백업의 `onprem-portal-dev`가 동기화한 Git 커밋을 기준으로 삼는다. 이 커밋이 로컬에 있어야 하며 작업 폴더의 HEAD는 더 최신이어도 된다. 미리보기에서 대상과 커밋을 확인한다.

```bash
python3 clusters/main/scripts/portal/pause-reset.py "${backup_root:?}" --pin
```

대상이 맞으면 적용 후 같은 옵션으로 확인한다. 다중 소스의 Helm 차트 버전은 유지한다. 중간 오류 시 원래 백업과 기존 HEAD를 유지하고 원인을 확인한 뒤 미리보기부터 반복한다. 고정 이후에는 검증할 때도 `--pin`을 사용한다. onprem-services의 project-lab-lab-api-prod 또한 Git 리비전 변경으로 차이가 표시될 수 있다.

```bash
python3 clusters/main/scripts/portal/pause-reset.py "${backup_root:?}" --pin --apply
python3 clusters/main/scripts/portal/pause-reset.py "${backup_root:?}" --pin
```

### 등록 인계

**기존 Argo CD 등록 전환** 기존 `onprem-*` Application과 AppProject의 YAML, 배포 리비전, 자동 동기화 정책, Helm releaseName과 PV 경로를 접근이 제한된 곳에 기록한다. 새 이름이 다른 앱이나 프로젝트에 사용 중이면 중단한다. GitOps 경로가 바뀌므로 기존 앱은 자동 동기화를 끄고 현재 정상 리비전에 고정한다. 다중 소스 앱은 Git 소스만 고정하고 Helm 버전을 유지한다. 기존 리소스의 [추적 정보](https://argo-cd.readthedocs.io/en/stable/user-guide/resource_tracking/)를 확인하고, 각 서비스의 전환 직전에만 이전 Application을 [비연쇄 삭제](https://argo-cd.readthedocs.io/en/stable/user-guide/app_deletion/)한다. 예를 들어 `argocd app delete onprem-identity --cascade=false`는 Keycloak 최종 덤프 검증 후 새 identity 등록 직전에 실행한다. 이전과 새 앱을 동시에 동기화하지 않는다. 인계 후 실제 서비스와 PVC UID, 새 앱의 관리 리소스를 확인하고 참조가 사라진 이전 AppProject만 정리한다. 실패하면 새 앱 동기화를 중단하고 비연쇄로 등록을 해제한 뒤 이전 리비전과 수동 동기화 설정으로 이전 등록을 복구한다. DB 쓰기 재개 후에는 데이터 복구 절차도 따른다.

기본 NFS 경로는 `<rootPath>/<cluster-id>`이다. 기존 경로가 클러스터 ID와 다르면 이전이 끝날 때까지 `storageId`로 지정한다. main 사이트의 기존 onprem 경로는 NFS 이전 절차를 마친 뒤에만 새 설정을 배포한다.

1. **main 반영 전에** 배포와 DAG 발행을 멈추고 실행 중인 작업을 마친다. Portal 접속을 차단하고 워크스페이스를 정지한다. Argo CD에서 아래 앱과 이를 재생성하는 상위 앱의 자동 동기화를 중지하고 진행 중인 동기화가 없는지 확인한다. 하위 앱을 다시 생성하는 상위 앱부터 멈춘다.
   - onprem-monitoring. Grafana 설정과 데이터를 먼저 백업하고 onprem-identity는 수동 동기화 상태로 둔다.
   - onprem-projects, onprem-project-policies, onprem-services
   - onprem-portal-dev, onprem-airflow-dev, onprem-airflow-prod, onprem-pipeline-access-dev, onprem-pipeline-access-prod
   - project-lab-dev-policies, project-lab-prod-policies, project-lab-lab-api-dev, project-lab-lab-api-prod, project-lab-demo-api-prod
2. 포털 백엔드를 0개로 축소하고 기존 프로젝트 정의와 앱, DAG 등록이 없는 새 GitOps 리비전을 main에 반영한다. 해당 리비전의 Portal projects.json, 개발 catalog.json, 운영 releases.yaml 내 catalog.json, 양쪽 pipeline-catalog, publishers.json, access/dev.json과 prod.json이 비었는지 확인한다. 아직 전체 clusters/main을 적용하지 않는다.
3. 구 경로를 참조하는 상위 앱은 새 리비전에 동기화하지 않는다. project-lab 전용 서비스와 정책, 대상 Namespace 밖의 PV를 검토한다. 다른 프로젝트가 있거나 소유권이 불명확하면 중단한다.
4. identity와 monitoring은 각각 DB 전환 시점에 인계한다. 나머지 13개 앱은 아래 인증 정보 준비 후 `--detach`로 한 번에 등록 해제한다. 이 단계에서 수동으로 삭제하지 않는다.

### 기존 포털 인증 정보 준비

기존 portal-dev가 공용 포털이고 새 portal이 없는 경우 삭제 전에 수정된 GitOps 작업 디렉터리에서 실행한다. 포털 배포와 인증 정보 변경을 중단하고 공용 레지스트리 범위를 확인한다.

```bash
python3 clusters/main/scripts/portal/stage-reset-secrets.py
python3 clusters/main/scripts/portal/stage-reset-secrets.py --apply
```

기본 실행은 미리보기다. 적용 시 portal Namespace와 이미지 pull, workspace-pull, GitOps writer, portal-release, portal-oidc, portal-service-registry Secret을 생성한다. 공용 범위는 유지하고 project-lab 경로는 null로 설정해 공용 규칙 상속을 막는다. 이 ID를 재사용할 때 범위를 새로 지정한다. 기존 데이터베이스, 세션, 파이프라인, 프로젝트별 인증 정보는 옮기지 않는다. 기존 대상이 다르면 덮어쓰지 않는다. 중단 후 같은 명령으로 재검증할 수 있다. PASS는 저장된 값 비교 결과이며 토큰 유효성은 별도로 검증한다. 이전 후 원본 인증 정보가 변경되면 삭제 전에 다시 대조한다.

### 기존 Application 13개 등록 해제

새 DB와 identity, monitoring 인계 및 포털 인증 정보 준비 후 기존 포털과 워크스페이스를 중지한다. Airflow 신규 실행과 CI 배포를 막는다. 최초 15개 앱 백업을 사용한다. 기존 DB가 실행 중일 때 아래 미리보기에서 활성 작업 0개와 대상 13개를 확인한다.

```bash
python3 clusters/main/scripts/portal/pause-reset.py "${backup_root:?}" --detach
python3 clusters/main/scripts/portal/pause-reset.py "${backup_root:?}" --detach --apply
```

등록 해제는 이전 단계의 비연쇄 해제를 자동화한다. 백업과 동일한 UID 및 고정된 설정을 확인하고 기존 Argo CD 리소스 finalizer만 제거한다. Namespace와 PVC, AppProject는 유지한다. 삭제 직전 resourceVersion 충돌이 발생하면 UID, 설정, 작업 상태와 finalizer 부재를 다시 검사한 뒤 최대 3회 재시도한다. 중간에 멈추면 원인을 확인한 뒤 동일한 백업으로 미리보기부터 반복한다. 활성 작업 검사는 실행 시점의 조회이므로 삭제 전에 신규 실행 차단을 유지한다.

## 3. 대상만 삭제

삭제 전에 [공통 PostgreSQL 설치와 기존 사이트 전환](공통-PostgreSQL.md)을 따라 database 단계, Keycloak 이전, 기존 계정 검증을 완료한다. Grafana는 보존과 복원을 검증한 뒤 별도 전환한다. 세 공통 DB Namespace와 identity, monitoring은 삭제 대상에서 제외한다. 빈 portal, airflow_dev, airflow_prod DB가 준비됐는지 확인한다.

아래 명령은 앞 단계가 완료된 사이트에만 사용한다. 첫 서버에서 이전과 같은 클러스터를 가리키는지 확인한다. 폐기하기로 한 Portal과 Airflow의 기존 DB에 한해 백업을 생략한다.

```bash
sudo k3s kubectl delete namespace project-lab-dev project-lab-prod --wait=true --timeout=10m
sudo k3s kubectl delete namespace airflow-dev-check airflow-dev airflow-prod --wait=true --timeout=10m
sudo k3s kubectl delete namespace portal-dev --wait=true --timeout=10m
```

명령이 실패하면 다음 단계로 진행하지 않는다. Terminating 상태에서는 잔여 리소스와 finalizer를 조사한다. 공용 NFS 경로를 삭제하거나 finalizer를 강제 제거하지 않는다. pipeline-project-lab-dev와 pipeline-project-lab-prod의 잔여 ValidatingAdmissionPolicy 및 Binding, 기존 portal-dev의 RoleBinding, ClusterRoleBinding과 전용 Role, ClusterRole, onprem-portal-dev AppProject를 점검해 이전 전용 항목만 회수한다. cluster-admin 등 공유 권한은 유지한다. 남은 project-lab-shared PV는 claimRef와 Retain 정책을 확인한 후 별도로 처리한다.

## 4. 신규 설치

1. Keycloak ai-platform에서 기존 portal-dev 클라이언트 ID를 portal로 바꾼다. 사용자와 그룹, 클라이언트 Secret과 기존 Portal 복귀 주소는 유지한다. 기존 portal 클라이언트가 있으면 충돌을 확인한다. Airflow Client ID는 유지한다. 기존 portal-dev Namespace 삭제 후 수정본이 있는 GitOps 루트에서 `python3 clusters/main/scripts/identity/rename-portal.py`로 확인하고 같은 명령에 `--apply`를 추가한다. master 관리자 인증으로 기존 클라이언트의 ID만 갱신하며 대상 충돌, 콜백 불일치 또는 portal-oidc Secret 불일치 시 중단한다. 적용 후 동일한 내부 UUID와 Secret을 확인한다.
2. 새 소스 저장소 루트에서 실제 GitOps 경로를 PLATFORM_GITOPS로 지정한다. `./platform-installer version`에서 API 10와 새 태그를 확인하고 `./platform-installer portal`을 실행한다. 포털 운영(GitOps의 `apps/portal/README.md`)과 Workspace 설정(GitOps의 `apps/portal/WORKSPACES.md`)에 따라 쓰기 토큰, 레지스트리, workspace-pull, portal-release를 준비한다. 이전 세션은 만료된다.
3. 다음은 GitOps 루트에서 실행한다. 사이트의 실제 CA 디렉터리를 사용한다. 기본 포털 설치에서 발급하지 않는 workspace와 apps 인증서도 준비한다.

```bash
scripts=clusters/main/scripts
ca="$HOME/.local/share/ai-platform-ca"
bash "$scripts/tls/create-ingress-tls.sh" "$ca" workspace apps
python3 "$scripts/airflow/prepare.py" --install --ca "$ca/ca.crt"
python3 "$scripts/airflow/prepare.py" --install --prod --ca "$ca/ca.crt"
python3 "$scripts/verification/check_tls.py" --ca "$ca/ca.crt" airflow-dev airflow-prod
```

4. 새 PostgreSQL 및 로그 PVC, Argo CD 동기화와 Airflow Scheduler 상태를 확인한다. 기존 서버에서 AttachProcessesToUnit 오류가 계속되면 Scheduler HTTP 검사 절차(GitOps의 `platform/dataops/airflow/README.md`)를 각 환경에 적용한다. 개발은 `scheduler-http.sh`, 운영은 `scheduler-http.sh --prod`를 사용한다. 이 설정은 노드의 exec 오류 자체를 고치지 않는다.
5. Grafana 이전과 기존 상위 앱 등록 해제를 확인한다. 소스 루트에서 `./platform-installer projects`로 projects, project-policies, monitoring을 등록한다. GitOps 루트에서 관리 디렉터리가 비어 있는지 확인하고 `sudo k3s kubectl apply -f clusters/main/services/bootstrap/portal.yaml`로 services를 등록한다. 상위 앱을 새 리비전으로 동기화한다. Portal 관리자 로그인과 빈 프로젝트 목록, 두 Airflow의 관리자 로그인과 빈 프로젝트 DAG 및 실행 기록을 검증한다. 검증 후 유지한 앱의 기존 자동 동기화 정책을 복원하고 서비스와 CI를 재개한다. 프로젝트 멤버십과 파이프라인 연결은 새 프로젝트에서 다시 설정한다.

### 첫 설치에서 Scheduler HTTP 설정 후에도 롤아웃이 멈출 때

`AttachProcessesToUnit` 오류가 반복되고 scheduler-http.sh 적용 후에도 이전 Pod가 남은 경우에만 사용한다. 새 DAG 실행을 차단하고 수정된 GitOps 루트에서 실행한다. PostgreSQL 17 도구를 Docker로 준비한 서버에서는 `export PLATFORM_PG_TOOLS=docker`를 설정한다.

```bash
python3 clusters/main/scripts/airflow/recover-scheduler.py
python3 clusters/main/scripts/airflow/recover-scheduler.py --apply
```

운영 환경은 두 명령 모두에 `--prod`를 추가한다. 원본 Pod의 exec 검사, 새 StatefulSet의 HTTP 검사, 공통 DB 연결과 활성 작업을 확인한다. 미리보기 통과 후 적용하면 기존 Pod UID를 조건으로 정상 종료를 요청한다. 교체 중에는 스케줄링이 잠시 중단된다. 이미 HTTP 검사로 전환된 경우에는 반복 삭제하지 말고 scheduler 로그를 확인한다. 이후 Pod 준비 상태와 Argo CD 동기화를 확인한다.
