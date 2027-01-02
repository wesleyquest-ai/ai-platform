# GitLab과 Container Registry

별도 서버가 없는 초기 환경에서 GitLab과 내장 Container Registry를 K3s 호스트의 Docker Compose 서비스로 실행합니다. GitLab에는 `ai-platform`과 `gitops`의 Git 저장소를 두고, Registry에는 빌드한 이미지를 저장합니다. Compose 서비스와 `${GITLAB_HOME}`의 데이터는 K3s와 별도로 호스트에서 관리합니다. 호스트나 디스크 자체에 장애가 나면 K3s와 GitLab이 함께 영향을 받을 수 있습니다.

## 준비

- 호스트에 Docker Engine과 Compose 플러그인을 설치합니다. 같은 호스트에서 이미 실행 중인 K3s와 GitLab에 필요한 메모리와 디스크 여유를 확인합니다. [GitLab 시스템 요구사항](https://docs.gitlab.com/install/requirements/)
- `.env.example`을 `.env`로 복사하고 실제 서버의 내부 IPv4 주소와 그 주소로 확인되는 DNS 이름을 설정합니다. 클라이언트, CI Runner, K3s 노드에서 이 주소에 접속할 수 있어야 합니다. 기본 포트는 웹·Git HTTPS `8443`, Registry HTTPS `5050`, Git SSH `2222`입니다.
- `GITLAB_HOME`은 저장소와 K3s 데이터 경로 밖의 절대 경로로 지정합니다. 기본값을 사용하는 경우 아래 디렉터리를 준비합니다. `tls/`에 `GITLAB_HOST`로 발급한 인증서 체인 `gitlab.crt`와 이에 대응하는 개인 키 `gitlab.key`를 둡니다. 사설 CA를 사용하면 접속하는 클라이언트와 빌드 환경에 해당 CA를 신뢰하도록 설정합니다. [GitLab Registry TLS 설정](https://docs.gitlab.com/administration/packages/container_registry/#configure-container-registry-under-an-existing-gitlab-domain)

```bash
cd foundation/gitlab
cp -n .env.example .env
sudo install -d -m 0750 /srv/gitlab /srv/gitlab/{config,logs,data,tls}
```

## 기존 GitLab 서버 인증서 갱신

플랫폼 내부 CA를 사용하는 사이트에서는 Docker Compose의 GitLab과 Registry가 하나의 서버 인증서를 사용합니다. 최초 설치 후 만료 30일 전까지 갱신을 시작합니다. 이 절차는 외부 GitLab용이며 클러스터 Ingress 자동 갱신과 별도로 실행합니다.

### 자동 갱신

GitLab과 K3s 제어면이 같은 호스트에 있고 기존 서버 키가 RSA 2048비트 이상이면 아래 절차를 사용합니다. 설치 전에 대상 클러스터, `.env`와 루트 CA를 확인합니다. 호스트에서 root가 실행할 스크립트는 신뢰할 수 있는 경로에서 검토합니다. 기존 인증서가 유효할 때 설치합니다.

```bash
cd foundation/gitlab
sudo GITLAB_CA_FILE=/etc/rancher/k3s/gitlab-registry-ca.crt bash install-renewal.sh
sudo /etc/ai-platform/gitlab-tls/run
sudo journalctl -t gitlab-tls
```

설치 시 전용 네임스페이스 `gitlab-tls`와 서비스 계정 `gitlab-renewal`을 만듭니다. [approver-policy](https://cert-manager.io/docs/policy/approval/approver-policy/) 정책 `platform-gitlab`은 지정한 GitLab DNS 이름과 내부 발급자, 서버 용도, 최대 90일만 허용합니다. 호스트의 root 작업은 기본적으로 `/etc/rancher/k3s/k3s.yaml`을 사용해 이 계정으로 요청합니다. 장기 서비스 계정 토큰은 만들지 않습니다.

호스트의 cron이 매일 현지 시간 03시 17분에 검사합니다. 남은 기간이 30일 이하면 기존 키로 갱신하며, 평소에는 두 포트의 인증서와 HTTP 상태를 검사합니다. 실패하면 로그의 `Renewal failed`를 확인하고 원인을 해결한 후 다시 실행합니다. 즉시 교체가 필요한 경우에만 `sudo /etc/ai-platform/gitlab-tls/run --renew`를 사용합니다. 설정이나 스크립트를 변경하면 설치 명령을 다시 실행합니다. 예약 중지는 `sudo rm /etc/cron.d/ai-platform-gitlab-tls`로 합니다.

### 수동 갱신과 노드 신뢰 설정

1. GitLab 호스트에서 Docker와 kubectl의 대상 클러스터를 확인합니다. `GITLAB_CA_FILE`은 신뢰한 루트 CA의 공개 PEM 파일입니다. 기본값은 `$HOME/.local/share/ai-platform-issuer/ca.crt`입니다. `.env`의 호스트, 경로와 포트가 실행 중인 서버와 일치해야 합니다.
2. `foundation/gitlab`에서 `bash renew-tls.sh`를 실행합니다. 기존 키로 서명 요청을 만들어 `cert-manager` 네임스페이스에서 `platform-internal-ca` 발급자에게 90일 인증서를 요청합니다. 별도 사이트는 `GITLAB_REQUEST_NAMESPACE`, `GITLAB_ISSUER`, `GITLAB_CERT_DAYS`를 지정합니다.
3. 자동 승인 대상이 아니라면 승인 담당자가 출력된 요청의 네임스페이스, 이름, CSR 해시, 공개 키, DNS 이름과 서버 용도를 확인한 뒤 10분 내에 [cert-manager 승인 절차](https://cert-manager.io/docs/usage/certificaterequest/)를 수행합니다. 승인 정책을 해제하지 않습니다.
4. 스크립트는 체인과 키를 대조하고 인증서 파일을 교체한 다음 NGINX를 다시 읽힙니다. 웹과 Registry가 새 인증서를 제공하고 각각 200, 401을 반환해야 합니다. 검사 실패 시 기존 파일을 복원합니다. `bash test-dns.sh check`는 지정 IP에서 TLS만 별도로 검사합니다.
5. Runner의 `tls-ca-file`에는 루트 CA를 설치합니다. Docker는 각 노드의 `/etc/docker/certs.d/<호스트>:<포트>/ca.crt`에 루트 CA를 둡니다. K3s는 각 노드의 [Registry 설정](https://docs.k3s.io/installation/private-registry)에 해당 주소의 `tls.ca_file`을 추가하고 기존 설정을 보존합니다. 변경한 설정은 노드를 순차 재시작한 뒤 확인합니다. 인증 없는 요청의 401 또는 403은 TLS 연결만 확인하며 실제 Pull은 별도 읽기 권한으로 검증합니다.

## 공유 호스트의 자원 배분

GitLab과 내장 Registry는 같은 Compose 컨테이너의 자원 한도를 공유합니다. `.env`의 `GITLAB_CPU_LIMIT`와 `GITLAB_MEMORY_LIMIT`에 서버 사양에 맞는 양수를 지정합니다. 예를 들어 CPU `2.0`은 CPU 두 개 분량의 상한이고, 메모리 `8g`는 8 GiB 상한입니다. 이 값은 단위 예시입니다. GitLab 공식 문서는 단일 노드에 16 GB를 기준으로, 메모리가 제한된 경우 최소 8 GB를 안내합니다. 한도를 정할 때 호스트 OS, K3s 구성요소, Pod에 필요한 여유도 계산합니다. [Compose 자원 옵션](https://docs.docker.com/reference/compose-file/services/#mem_limit) · [GitLab 메모리 요구사항](https://docs.gitlab.com/install/requirements/#memory)

GitLab을 실행하는 노드의 K3s에서도 GitLab 상한과 OS 등 호스트 서비스에 필요한 자원을 고려해 kubelet의 `systemReserved`를 정합니다. 이 값은 Kubernetes 스케줄러가 Pod에 할당할 수 있는 `Allocatable`을 줄입니다. 프로젝트별 `ResourceQuota`는 각 Namespace의 Pod 사용 한도에 적용됩니다. [Kubernetes 노드 자원 예약](https://kubernetes.io/docs/tasks/administer-cluster/reserve-compute-resources/)

예를 들어 GitLab에 CPU `2.0`과 메모리 `8g`를 배정하고, 호스트 서비스에 CPU `500m`과 메모리 `1Gi`가 필요하다고 측정했다면 아래와 같이 계산할 수 있습니다. 기존 예약과 퇴거 임계값도 고려해 실제 값을 정합니다. 아래 값은 [기존 노드 자원 예약](../../docs/operations/노드-관리.md#예약값-검토-및-적용)의 해당 호스트에 입력합니다. 별도 kubelet 파일에 중복 지정하지 않습니다. [K3s kubelet 설정](https://docs.k3s.io/installation/configuration#kubelet-configuration-files)

```yaml
k3s_system_reserved:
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

GitLab 설정, 암호화 키와 TLS 개인 키는 접근 권한을 제한하고 저장소에 커밋하지 않습니다.

## 별도 GitLab 서버와 Runner 연결

GitLab과 Runner가 같은 호스트에 있어도 GitLab HTTPS 주소와 Registry 주소는 외부에서 사용할 DNS 이름으로 통일한다. GitLab 전용 Docker 네트워크에 의존하지 않는다. Runner 관리자, 작업 컨테이너, Docker 데몬, 각 K3s 노드는 별도의 DNS 설정과 인증서 신뢰 목록을 사용할 수 있다. 외부 PC의 hosts 변경만으로는 이들 환경에 적용되지 않는다.

Runner 호스트에서 아래 환경변수를 설정한다. GITLAB_CA_FILE은 공개 CA 인증서의 절대 경로다. 서버 인증서를 직접 신뢰하던 Runner는 루트 CA로 변경하고 작업이 없을 때 재시작한다. 개인 키는 복사하지 않는다.

```bash
: "${GITLAB_HOST:?}" "${GITLAB_IP:?}" "${GITLAB_CA_FILE:?}"
web_port=${GITLAB_HTTPS_PORT:-8443}
registry_port=${GITLAB_REGISTRY_PORT:-5050}
curl --cacert "$GITLAB_CA_FILE" --resolve "$GITLAB_HOST:$web_port:$GITLAB_IP" \
  -fsS -o /dev/null -w '%{http_code}\n' "https://$GITLAB_HOST:$web_port/users/sign_in"
curl --cacert "$GITLAB_CA_FILE" --resolve "$GITLAB_HOST:$registry_port:$GITLAB_IP" \
  -sSI "https://$GITLAB_HOST:$registry_port/v2/"
```

로그인 페이지는 200, 비공개 Registry는 인증 전 401과 GitLab JWT 인증 주소를 반환해야 한다. 이 응답만으로 이미지 Push 권한이 검증되지는 않는다. 외부 접속을 허용할 때는 Runner, K3s 노드 등 필요한 출발지만 허용하고 [Docker의 방화벽 처리](https://docs.docker.com/engine/network/packet-filtering-firewalls/)를 고려해 다른 호스트에서도 확인한다.

### 그룹 Runner 최초 등록

GitLab 그룹의 Build → Runners에서 그룹 Runner를 만든다. 보호된 main 및 태그에서만 실행하도록 Protected를 켜고 Run untagged jobs를 켠다. 보호되지 않은 MR용 Runner는 별도로 준비한다. [공식 등록 절차](https://docs.gitlab.com/runner/register/)를 따른다. 아래는 Docker executor 한 대의 예시다. 기존 등록 볼륨에는 다시 등록하지 않는다.

```bash
runner_image=gitlab/gitlab-runner:alpine-v19.6.2
runner_config=ai-platform-runner-config
docker volume create "$runner_config"
docker run --rm -i --network none -v "$runner_config:/etc/gitlab-runner" \
  --entrypoint sh "$runner_image" -ec '
    mkdir -p /etc/gitlab-runner/certs
    cat > "/etc/gitlab-runner/certs/$1.crt"
  ' sh "$GITLAB_HOST" < "$GITLAB_CA_FILE"
docker run --rm -it --add-host "$GITLAB_HOST:$GITLAB_IP" \
  -v "$runner_config:/etc/gitlab-runner" --entrypoint sh "$runner_image" -ec '
    printf "Runner authentication token " >&2
    read -rs CI_SERVER_TOKEN
    export CI_SERVER_TOKEN
    exec gitlab-runner register --non-interactive --name ai-platform-docker \
      --url "https://$1:$2" --tls-ca-file "/etc/gitlab-runner/certs/$1.crt" \
      --executor docker --docker-image alpine:3.22 --docker-extra-hosts "$1:$3" \
      --docker-cpus 2 --docker-memory 4g --docker-pull-policy if-not-present
  ' sh "$GITLAB_HOST" "$web_port" "$GITLAB_IP"
```

등록 볼륨의 config.toml에는 인증 토큰이 있다. 파일 권한을 0600으로 유지한다. 초기 설정은 전체 concurrent를 1로 두고 해당 `[[runners]]` 아래 request_concurrency를 2로 둔다. 후자는 작업 요청 개수이며 동시 빌드 수를 늘리지 않는다.

최초 등록 직후 아래 명령으로 적용한다.

```bash
docker run --rm --network none -v "$runner_config:/etc/gitlab-runner" \
  --entrypoint sh "$runner_image" -ec '
    file=/etc/gitlab-runner/config.toml
    grep -q "request_concurrency" "$file" || sed -i "/^\[\[runners\]\]$/a\  request_concurrency = 2" "$file"
    chmod 600 "$file"
  '
```

### 기동과 확인

Docker 소켓은 Runner 관리 컨테이너에만 제공한다. 작업 컨테이너에는 전달하지 않는다. 관리자 컨테이너가 호스트 Docker 데몬을 제어하므로 신뢰할 수 있는 그룹 전용으로 운영한다. Runner를 별도 호스트에 배치하면 GitLab 장애와 빌드 자원 경합을 줄일 수 있다.

```bash
docker run -d --restart unless-stopped --name ai-platform-gitlab-runner \
  --cpus 1 --memory 512m --add-host "$GITLAB_HOST:$GITLAB_IP" \
  -v "$runner_config:/etc/gitlab-runner" -v /var/run/docker.sock:/var/run/docker.sock \
  "$runner_image"
docker exec ai-platform-gitlab-runner gitlab-runner verify
```

기존 컨테이너는 작업이 없을 때 `docker restart ai-platform-gitlab-runner`로 재시작한다. 서버 이전 시 DNS 또는 관리자 컨테이너의 add-host와 config.toml의 extra_hosts를 함께 갱신한다. [CI 변수와 전환 순서](../../docs/development/CI-CD.md)를 확인한다.

## 선택 사항 · GitLab 배포 경로 검증

기존 GitHub 포털을 유지하면서 별도 네임스페이스에서 GitLab CI, Registry, Argo CD와 K3s 연동을 시험하려면 [테스트 포털 검증과 정리](검증.md)를 따른다. 일반 설치에는 테스트용 DNS 변경과 임시 토큰 발급이 필요하지 않다.
