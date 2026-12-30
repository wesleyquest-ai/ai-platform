# PostgreSQL 설치와 기존 사이트 전환

[설치 매뉴얼](README.md) · [플랫폼 운영](플랫폼-운영.md)

두 저장소의 설치 API 10 호환성을 확인한다. 아래 GitOps 경로는 별도 GitOps 저장소 루트를 기준으로 한다.

설치 API 10에서 CloudNativePG가 세 클러스터를 관리한다. DB 연결은 클러스터 내부 TCP 5432만 사용한다.

| Argo CD 앱 | Namespace | 쓰기 서비스 | 애플리케이션 DB |
|---|---|---|---|
| database | database | postgres-platform-rw.database.svc | keycloak, portal, grafana, airflow_dev, airflow_prod |
| database-dev | database-dev | postgres-project-rw.database-dev.svc | 개발 프로젝트별 등록 |
| database-prod | database-prod | postgres-project-rw.database-prod.svc | 운영 프로젝트별 등록 |

cnpg는 cnpg-system에 [공식 차트](https://cloudnative-pg.io/charts/)로 설치한다. K3s 자체 저장소와 Argo CD는 변경하지 않는다. 세 클러스터는 각각 PostgreSQL 17 인스턴스 1개와 50Gi PVC로 시작한다. CNPG 기본 초기화 계정은 서비스에 배포하지 않는다.

## DB 운영 명령

GitOps 루트의 `clusters/main/scripts/database/`에서 DB 작업별 실행 파일을 관리한다. 이전 `scripts/` 바로 아래에 있던 명령은 아래 경로로 이동했다. 기존 백업 파일은 그대로 사용한다.

| 파일 | 용도 |
|---|---|
| `credentials.py` | 설치기가 역할과 서비스별 Secret을 준비한다. 이전 파일명은 `database.py`였다. |
| `backup-grafana.py` | 기존 Grafana의 SQLite 온라인 백업 |
| `migrate-keycloak.py` | Keycloak 사전 백업, 격리 복원 시험, 중단 후 최종 이전 |
| `backup-platform.py` | 이전 완료 후 플랫폼 PostgreSQL 논리 백업 |

각 명령은 `--help`로 인자를 확인할 수 있다. `migrate-keycloak.py`에 백업 경로만 전달하면 최종 이전을 시도한다. 원본과 빈 대상의 연결은 `--preflight`로 검사한다. 백업만 만들 때는 `--backup-only`, 격리 복원 시험에는 `--test-restore`를 사용한다.

## 신규 설치

1. 두 저장소의 설치 API 10와 GitOps main 반영을 확인한다. 최초 생성 전에 clusters/main/config/storage.yaml의 database.storageClass와 가용 용량을 확인한다. 변경한 경우 GitOps 루트에서 `python3 clusters/main/scripts/render-delivery.py`로 다시 렌더링한다. 기존 PVC 이전은 별도 작업이다.
2. 소스 루트에서 bootstrap과 repo를 마친 후 `./platform-installer database`를 실행한다. 원격에서는 `./platform-installer --remote database`를 사용한다. 운영자 설치, 역할별 Secret 생성, 세 Cluster Ready와 다섯 Database applied 확인까지 기다린다. 모든 앱을 한꺼번에 등록하면 이 순서를 보장할 수 없다.
3. 새 사이트에서 projects → identity → Argo CD의 identity 수동 Sync → sso → portal 순으로 실행한다. Airflow는 별도 설치(GitOps의 `platform/dataops/airflow/README.md`)한다. 플랫폼 DB 이름과 로그인 역할은 일치한다. [역할](https://cloudnative-pg.io/docs/current/declarative_role_management/)별 암호는 database의 basic-auth Secret에 보관하고 각 앱에 필요한 필드만 제공한다. 기존 Secret을 자동 교체하지 않는다.
4. `./platform-installer verify`와 각 앱의 실제 로그인, 개발·운영 DAG 실행을 확인한다. 아래 명령은 첫 K3s 서버에서 실행한다.

```bash
sudo k3s kubectl get clusters.postgresql.cnpg.io -A
sudo k3s kubectl -n database get databases.postgresql.cnpg.io
sudo k3s kubectl get pvc -A
```

## 기존 사이트 전환

**전환 전 확인** 기존 서버의 `portal-dev`가 실제 공용 포털일 수 있다. GitOps main 반영 전에 이전 포털 앱과 상위 앱의 자동 동기화를 멈추고 백업 및 초기화 범위를 확인한다. API 8에서 분리된 DB를 이미 배포했다면 database 동기화도 중지한다. 설치기는 `portal_prod` 또는 `portal_dev` 관련 리소스가 있으면 중단한다. 운영 DB의 쓰기 중지, 별도 백업, 격리된 환경에서 portal DB로 복원 시험, 소유권 및 연결 Secret 전환을 계획한 후 진행한다. 개발 DB는 운영 DB에 병합하지 않는다. 기존 Namespace, DB, Secret은 자동 삭제하지 않는다.


**기존 Argo CD 등록 전환** 기존 `onprem-*` Application과 AppProject의 YAML, 배포 리비전, 자동 동기화 정책, Helm releaseName과 PV 경로를 접근이 제한된 곳에 기록한다. 새 이름이 다른 앱이나 프로젝트에 사용 중이면 중단한다. GitOps 경로가 바뀌므로 기존 앱은 자동 동기화를 끄고 현재 정상 리비전에 고정한다. 다중 소스 앱은 Git 소스만 고정하고 Helm 버전을 유지한다. 기존 리소스의 [추적 정보](https://argo-cd.readthedocs.io/en/stable/user-guide/resource_tracking/)를 확인하고, 각 서비스의 전환 직전에만 이전 Application을 [비연쇄 삭제](https://argo-cd.readthedocs.io/en/stable/user-guide/app_deletion/)한다. 예를 들어 `argocd app delete onprem-identity --cascade=false`는 Keycloak 최종 덤프 검증 후 새 identity 등록 직전에 실행한다. 이전과 새 앱을 동시에 동기화하지 않는다. 인계 후 실제 서비스와 PVC UID, 새 앱의 관리 리소스를 확인하고 참조가 사라진 이전 AppProject만 정리한다. 실패하면 새 앱 동기화를 중단하고 비연쇄로 등록을 해제한 뒤 이전 리비전과 수동 동기화 설정으로 이전 등록을 복구한다. DB 쓰기 재개 후에는 데이터 복구 절차도 따른다.

기본 NFS 경로는 `<rootPath>/<cluster-id>`이다. 기존 경로가 클러스터 ID와 다르면 이전이 끝날 때까지 `storageId`로 지정한다. main 사이트의 기존 onprem 경로는 NFS 이전 절차를 마친 뒤에만 새 설정을 배포한다.

**main 반영 전에** 상위 앱 및 onprem-monitoring 자동 동기화를 멈추고 onprem-identity 수동 동기화를 유지한다. 기존 Grafana의 저장 방식, 사용자·조직·대시보드·데이터 소스·알림과 인증 설정을 백업한다. 임시 SQLite 파일은 Pod 교체로 사라질 수 있다. [Grafana 백업](https://grafana.com/docs/grafana/latest/administration/back-up-grafana/)과 복원 시험을 먼저 마친다. 기존 Portal 및 Airflow를 폐기하기로 한 사이트에서만 [초기화](포털-Airflow-초기화.md)를 병행한다.

### Grafana SQLite 사전 백업

Grafana 13에서 기존 `dashboard` 테이블이 비어 있어도 대시보드가 존재할 수 있다. 백업에서 `SELECT name FROM resource WHERE resource='dashboards' ORDER BY name`으로 UID를 조회해 GitOps 정의와 비교한다. UID가 같아도 내용과 변경 이력은 다를 수 있다. 사용자 설정과 조직 권한, 데이터 소스, 알림 구성은 별도로 대조한다.

기존 monitoring-grafana Pod 한 개가 storage emptyDir을 /var/lib/grafana에 마운트하고 기본 SQLite DB를 사용하는 사이트에서만 실행한다. Grafana 설정과 데이터베이스 환경변수를 먼저 확인한다. Pod 교체, sso, projects 실행 전에 해당 노드의 GitOps 루트에서 실행한다. 로컬 Docker에 지정한 Python 3.12 이미지가 있어야 한다.

```bash
grafana_dir=$(mktemp -d "$HOME/grafana-preflight-XXXXXXXX") &&
"$HOME/.venvs/platform-install/bin/python" clusters/main/scripts/database/backup-grafana.py "$grafana_dir/grafana.db"
```

스크립트는 현재 Pod의 볼륨을 UID 472로 읽기 전용 마운트하고 [SQLite 온라인 백업](https://sqlite.org/backup.html)을 수행한다. 임시 공간은 256 MiB이다. Pod UID와 백업 무결성, 주요 테이블 건수를 확인하고 파일을 0600으로 보관한다. 백업 실패 시 Pod를 유지하고 원인을 확인한다. [Grafana 백업 안내](https://grafana.com/docs/grafana/latest/administration/back-up-grafana/)에 따라 설정, 암호화 키, 플러그인과 프로비저닝 자료도 별도로 보존하고 접근 제한된 외부 저장소에 암호화하여 보관한다. 전환 전에 같은 버전으로 격리 복원 시험과 PostgreSQL 이전 검증을 마친다.

### 중단 전 Keycloak 사전 백업

첫 서버의 GitOps 루트에서 기존 DB가 실행 중일 때 아래 명령을 사용한다. 클러스터 설정은 변경하지 않는다. 백업은 인증 정보를 포함하므로 Git 밖의 개인 디렉터리에 저장하고 별도 저장소에 암호화해 보관한다.

Python 3.12와 PyYAML은 기존 uv 가상환경을 사용한다. 로컬에 PostgreSQL 17 클라이언트가 없으면 아래처럼 Docker 모드를 선택한다. Docker 데몬과 K3s가 같은 Linux 서버에 있어야 한다. 이 모드는 [공식 PostgreSQL 이미지](https://hub.docker.com/_/postgres)에서 클라이언트만 실행한다. 접속할 때는 [호스트 네트워크](https://docs.docker.com/engine/network/drivers/host/)로 loopback port-forward에 연결하고 임시 pgpass 파일만 읽기 전용으로 마운트한다. 버전과 덤프 목차는 네트워크 없이 확인한다. 컨테이너는 종료 시 제거된다.

```bash
source "$HOME/.venvs/platform-install/bin/activate"
export PLATFORM_PG_TOOLS=docker
backup_dir=$(mktemp -d "$HOME/keycloak-preflight-XXXXXXXX") &&
python3 clusters/main/scripts/database/migrate-keycloak.py --backup-only "$backup_dir/keycloak.dump"
```

이미지 자동 다운로드는 끄고 기존 Keycloak과 동일한 digest를 사용한다. 이미지가 없다는 오류가 날 때만 GitOps 루트에서 아래 명령으로 준비한 후 사전 백업을 다시 실행한다.

```bash
sudo docker pull "$(python3 -c 'import sys; sys.path.insert(0,"clusters/main/scripts"); from common.postgres import IMAGE; print(IMAGE)')"
```

최종 이전 및 backup-platform.py에서도 같은 환경 변수를 사용한다. 새 터미널에서는 가상환경 활성화와 export를 반복한다. 로컬에 PostgreSQL 17 도구가 있다면 `unset PLATFORM_PG_TOOLS`로 로컬 모드를 사용한다.

사전 백업이 성공하면 같은 터미널에서 직접 생성한 덤프를 시험 복원한다.

```bash
python3 clusters/main/scripts/database/migrate-keycloak.py --test-restore "$backup_dir/keycloak.dump"
```

이 명령은 Kubernetes에 접속하지 않는다. 네트워크를 차단한 임시 Docker 컨테이너의 PostgreSQL 17에 일반 역할로 [단일 트랜잭션 복원](https://www.postgresql.org/docs/17/app-pgrestore.html)을 실행한다. 임시 저장 공간은 512 MiB이며 종료 시 제거된다. `PASS isolated restore`와 함께 realm, 사용자, 클라이언트 건수가 모두 양수인지 확인한다. 실패하면 전환을 중단하고 원인을 확인한다.

전환 시에는 쓰기를 중지한 뒤 새 경로에 최종 덤프를 생성한다. 사전 백업을 최종 이관에 그대로 사용하지 않는다.

### Keycloak 중단 전 연결 확인

새 플랫폼 DB가 준비된 후 기존 Keycloak을 실행한 채 GitOps 루트에서 다음 명령을 실행한다. 기존 DB 사용자와 대상 DB의 public 테이블 부재를 확인하고, PostgreSQL 17 기본 서버에 TLS로 두 차례 새로 연결해 계정과 public 스키마 내 객체 생성 권한을 확인한다.

```bash
python3 clusters/main/scripts/database/migrate-keycloak.py --preflight
```

명령마다 별도 포트 포워딩을 사용한다. 최종 PASS가 없으면 이관하지 않는다. 이 검사는 실제 애플리케이션 Pod의 네트워크 경로나 복원 성공을 보장하지 않는다. 복원 중 오류가 나면 대상 DB 상태를 확인한다. 쓰기 명령은 자동 재시도하지 않는다.

### 전환 순서

1. 새 GitOps 리비전에서 `./platform-installer database`까지만 실행한다. 기존 앱을 그대로 유지하고 대상 DB가 비어 있는지 확인한다. 기존 Keycloak의 app-password는 그대로 쓴다. 기존 Secret이나 PVC를 삭제하지 않는다.
2. Keycloak 접속 중단을 공지하고 관리자 로그인을 포함한 쓰기를 차단한다. 기존 복제본 수와 기존 GitOps 커밋을 기록한다. 첫 서버에 앞서 확인한 PostgreSQL 17 클라이언트 환경과 Python 3.12, PyYAML을 준비한다. GitOps 루트에서 다음 명령을 실행한다.

```bash
sudo k3s kubectl -n identity get deployment keycloak
sudo k3s kubectl -n identity scale deployment/keycloak --replicas=0
sudo k3s kubectl -n identity wait --for=delete pod -l app.kubernetes.io/name=keycloak --timeout=300s
backup=$(mktemp -d "$HOME/keycloak-transfer-XXXXXXXX")
python3 clusters/main/scripts/database/migrate-keycloak.py "$backup/keycloak.dump"
```

3. 스크립트는 loopback port-forward로 원본을 [pg_dump](https://www.postgresql.org/docs/17/app-pgdump.html)하고 빈 대상에 단일 트랜잭션으로 복원한다. 기존 사용자 존재와 public 테이블별 행 수를 대조한 뒤 identity/keycloak-postgres에 jdbc-url을 추가한다. 오류가 나면 중단한다. 이미 복원된 DB를 덮어쓰지 않는다.
4. 소스 루트에서 `./platform-installer identity`를 실행하고 Argo CD에서 identity를 **Prune 해제 상태로** 동기화한다. 기존 계정, Realm, 그룹, 관리자 권한과 SSO를 검사한다. 기존 StatefulSet 등이 남아 있으면 일시적으로 OutOfSync가 표시된다. 검증 후 기존 DB를 중지하고 백업과 PVC를 보존한다. 보존 정책과 삭제 diff를 확인한 뒤 이전 DB 전용 리소스만 별도 정리한다.
5. 전환 후 쓰기 전까지 실패 시 기존 리비전으로 identity만 되돌리고 원래 DB와 Keycloak 복제본 수를 복구한다. 새 DB에 쓰기가 있었다면 두 DB를 대조하고 데이터를 복구한 후 재개한다.
6. 기존 onprem-monitoring은 기존 Git 리비전에 고정해 두고 Grafana 복원 시험과 전환 준비가 끝난 후 비연쇄로 등록을 해제한다. **기존 설정을 새 PostgreSQL에 자동 이관하지 않는다.** 이전 방안을 검증한 후 GitOps 루트에서 `python3 clusters/main/scripts/database/credentials.py grafana`로 연결 Secret을 준비한다. 새 monitoring.yaml을 적용하면 자동 동기화가 재개된다. 백업 복원과 대시보드, 알림, SSO 검증을 마친다. 기존 Grafana 보존을 확인하기 전에는 projects를 실행하지 않는다.

## 격리와 운영

- [pg_hba](https://cloudnative-pg.io/docs/current/postgresql_conf/)에서 각 역할의 자기 DB에만 TLS와 SCRAM을 허용한다. sslmode=require는 암호화를 요구하며 서버 이름까지 검증하지 않는다. NetworkPolicy 적용과 교차 DB 접속 거부를 현장에서 시험한다.
- 개발 Airflow 연결 상한은 35개, 운영은 75개다. CPU와 디스크, 장애 범위는 플랫폼 DB가 공유한다. 성능 격리가 필수라면 개발 Airflow부터 별도 클러스터로 이전한다. 프로젝트 DB도 같은 단일 노드의 디스크 장애 영향을 받는다.
- 두 프로젝트 클러스터는 기본적으로 앱 접속을 거부한다. 자동 DB 발급은 없다. 등록 시 환경 오버레이에 서비스별 Database와 소유자·앱 역할을 선언하고 필요한 스키마 권한만 부여한다. 예를 들어 project_lab_chatbot의 소유자는 project_lab_chatbot_owner, 실행 계정은 project_lab_chatbot_app이다. 해당 앱의 TLS 접속 규칙을 최종 reject 앞에 추가하고 양쪽 NetworkPolicy에서 해당 Namespace와 Pod만 허용한다. 앱 Namespace의 chatbot-postgres Secret에는 DATABASE_URL만 제공한다. 환경별 암호를 공유하지 않는다.
- DB 보존 정책은 retain이다. 앱이나 Namespace 삭제만으로 공용 DB가 초기화되지 않는다. GitOps 루트에서 `python3 clusters/main/scripts/database/backup-platform.py "$HOME/platform-$(date +%Y%m%d-%H%M%S)"`로 다섯 DB의 논리 백업과 목차를 만든다. 프로젝트 DB, 역할과 Secret은 별도 보존한다. 독립 저장소에 암호화해 보관하고 격리된 복원 시험을 실시한다.
- local-path는 노드 종속이다. 고가용성과 자동 백업은 설정되지 않았다. 운영 전 별도 장애 영역에 백업, WAL 보관, 복구 시험과 노드 분산을 준비한다. 세 노드 이상에서 스토리지와 스케줄링을 확인한 후 인스턴스를 3개로 늘려 장애 전환을 검증한다.
