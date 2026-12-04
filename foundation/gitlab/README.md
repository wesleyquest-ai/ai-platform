# GitLab과 Container Registry

별도 서버가 없는 초기 환경에서 GitLab과 내장 Container Registry를 K3s 호스트의 Docker Compose 서비스로 실행합니다. GitLab에는 `ai-platform`과 `gitops`의 Git 저장소를 두고, Registry에는 빌드한 이미지를 저장합니다. Compose 서비스와 `${GITLAB_HOME}`의 데이터는 K3s를 재구축하는 동안에도 호스트에서 관리합니다. 호스트나 디스크 자체에 장애가 나면 K3s와 GitLab이 함께 영향을 받을 수 있습니다.

## 준비

- 호스트에 Docker Engine과 Compose 플러그인을 설치합니다. 같은 호스트에서 이미 실행 중인 K3s와 GitLab에 필요한 메모리와 디스크 여유를 확인합니다. [GitLab 시스템 요구사항](https://docs.gitlab.com/install/requirements/)
- `.env.example`을 `.env`로 복사하고 실제 서버의 내부 IPv4 주소와 그 주소로 확인되는 DNS 이름을 설정합니다. 클라이언트, CI Runner, K3s 노드에서 이 주소에 접속할 수 있어야 합니다. 기본 포트는 웹·Git HTTPS `8443`, Registry HTTPS `5050`, Git SSH `2222`입니다.
- `GITLAB_HOME`은 저장소와 K3s 데이터 경로 밖의 절대 경로로 지정합니다. 기본값을 사용하는 경우 아래 디렉터리를 준비합니다. `tls/`에 `GITLAB_HOST`로 발급한 인증서 체인 `gitlab.crt`와 이에 대응하는 개인 키 `gitlab.key`를 둡니다. 사설 CA를 사용하면 접속하는 클라이언트와 빌드 환경에 해당 CA를 신뢰하도록 설정합니다. [GitLab Registry TLS 설정](https://docs.gitlab.com/administration/packages/container_registry/#configure-container-registry-under-an-existing-gitlab-domain)

```bash
cd foundation/gitlab
cp -n .env.example .env
sudo install -d -m 0750 /srv/gitlab /srv/gitlab/{config,logs,data,tls}
```

## 공유 호스트의 자원 배분

GitLab과 내장 Registry는 같은 Compose 컨테이너의 자원 한도를 공유합니다. `.env`의 `GITLAB_CPU_LIMIT`와 `GITLAB_MEMORY_LIMIT`에 서버 사양에 맞는 양수를 지정합니다. 예를 들어 CPU `2.0`은 CPU 두 개 분량의 상한이고, 메모리 `8g`는 8 GiB 상한입니다. 이 값은 단위 예시입니다. GitLab 공식 문서는 단일 노드에 16 GB를 기준으로, 메모리가 제한된 경우 최소 8 GB를 안내합니다. 한도를 정할 때 호스트 OS, K3s 구성요소, Pod에 필요한 여유도 계산합니다. [Compose 자원 옵션](https://docs.docker.com/reference/compose-file/services/#mem_limit) · [GitLab 메모리 요구사항](https://docs.gitlab.com/install/requirements/#memory)

GitLab을 실행하는 노드의 K3s에서도 GitLab 상한과 OS 등 호스트 서비스에 필요한 자원을 고려해 kubelet의 `systemReserved`를 정합니다. 이 값은 Kubernetes 스케줄러가 Pod에 할당할 수 있는 `Allocatable`을 줄입니다. 프로젝트별 `ResourceQuota`는 각 Namespace의 Pod 사용 한도에 적용됩니다. [Kubernetes 노드 자원 예약](https://kubernetes.io/docs/tasks/administer-cluster/reserve-compute-resources/)

예를 들어 GitLab에 CPU `2.0`과 메모리 `8g`를 배정하고, 호스트 서비스에 CPU `500m`과 메모리 `1Gi`가 필요하다고 측정했다면 아래와 같이 계산할 수 있습니다. 기존 예약과 퇴거 임계값도 고려해 실제 값을 정합니다. K3s v1.32 이상에서는 해당 노드의 `/var/lib/rancher/k3s/agent/etc/kubelet.conf.d/10-shared-host.conf` 같은 파일에 반영할 수 있습니다. [K3s kubelet 설정](https://docs.k3s.io/installation/configuration#kubelet-configuration-files)

```yaml
apiVersion: kubelet.config.k8s.io/v1beta1
kind: KubeletConfiguration
systemReserved:
  cpu: 2500m
  memory: 9Gi
```

설정을 적용해 해당 노드의 K3s를 재시작한 뒤 `kubectl describe node <노드명>`에서 `Capacity`와 `Allocatable`을 확인합니다. GitLab 이미지와 저장소 데이터의 디스크 여유는 `GITLAB_HOME`이 위치한 파일시스템에서 별도로 확인합니다.

## 시작과 확인

`.env`에 실제 값을 설정하고 인증서와 키를 준비한 뒤 실행합니다.

```bash
docker compose config --quiet
docker compose up -d
docker compose exec -T gitlab gitlab-ctl status
```

폐쇄망에서는 지정된 GitLab 이미지를 승인된 절차로 반입해 Docker에 로드한 뒤 `docker compose up -d --pull never`로 시작합니다. 초기 기동이 끝나면 설정한 GitLab HTTPS 주소에서 `root`로 로그인합니다. 초기 비밀번호는 컨테이너의 `/etc/gitlab/initial_root_password`에서 관리자만 확인하고 변경합니다. [GitLab Docker 설치 가이드](https://docs.gitlab.com/install/docker/installation/)

## GitOps와 연동

- GitLab에서 `ai-platform`과 `gitops` 프로젝트를 생성합니다. Argo CD에는 `gitops` 저장소 읽기 권한만 부여하고, HTTPS에 사설 CA를 쓰는 경우 Argo CD에 CA를 등록합니다. [Argo CD 비공개 저장소 연결](https://argo-cd.readthedocs.io/en/stable/user-guide/private-repositories/)
- CI는 GitLab Registry에 이미지를 푸시합니다. K3s에서 비공개 이미지를 쓰는 Namespace에는 `read_registry` 권한의 인증정보로 이미지 Pull Secret을 구성합니다. 사설 CA는 이미지를 가져오는 각 K3s 노드의 Registry 설정에서도 신뢰하도록 설정합니다. [GitLab 배포 토큰](https://docs.gitlab.com/user/project/deploy_tokens/) · [K3s 사설 Registry 설정](https://docs.k3s.io/installation/private-registry)
- Registry를 전환할 때는 필요한 이미지와 차트를 새 주소에서 가져올 수 있는지 확인한 뒤, 대상 Application의 이미지 또는 차트 참조를 바꿉니다.

GitLab 데이터 백업과 함께 `${GITLAB_HOME}/config`의 설정·암호화 키 및 `${GITLAB_HOME}/tls`의 인증서·키를 보호된 별도 위치에 보관합니다. [GitLab 백업 가이드](https://docs.gitlab.com/administration/backup_restore/backup_gitlab/)
