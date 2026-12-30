# 두 사용자 개발환경 검증

저장소 루트에서 Python 3.9 이상과 Docker를 사용해 실행한다.

```sh
python3 tests/workspace/verify.py
```

Docker에 `python:3.11-slim`과 `traefik:v3.7.16` 이미지가 필요하다. 없으면 Docker가 내려받는다.
테스트는 임의의 `ws-check-` 접두사로 내부 네트워크와 볼륨을 만든다. 호스트 포트를 게시하지 않는다.
종료 시 테스트에서 생성한 컨테이너, 네트워크와 볼륨을 정리한다.

두 사용자에게 같은 UID와 다른 홈 볼륨을 할당한다. 각 HTTP 서버는 자기 홈에 저장된 이름을 반환한다.
Traefik의 [ForwardAuth](https://doc.traefik.io/traefik/reference/routing-configuration/http/middlewares/forwardauth/)가
각 라우터에 고정된 소유자와 임시 토큰을 대조한다. 토큰은 테스트 전용이다.
정상 접속, 교차 접속 거부, 컨테이너 사이 직접 연결 차단, 프로젝트 공유 읽기와 쓰기,
공용 볼륨 쓰기 거부, 중지 후 컨테이너 재생성, 인증 장애, 권한 회수 후 새 요청 거부,
개인 홈 삭제 후 다른 사용자와 프로젝트 파일 보존을 확인한다.

## 운영 전 별도 검증

- 별도 테스트 프로젝트에서 실제 Portal과 Keycloak의 두 계정으로 소유권 검사를 반복한다.
  다른 사용자의 URL과 기존 WebSocket 연결을 포함해 권한 회수 후 접근이 종료되는지 확인한다.
- K3s NetworkPolicy로 같은 노드와 다른 노드에서 Pod 간 직접 접속 및 NFS 서버 직접 접근을 차단한다.
  Kubernetes API를 통해 다른 사용자의 PVC를 연결하거나 컨테이너에 접속할 수 없는지 확인한다.
- 실제 NFS CSI에서 재배치 후 홈 보존과 삭제 후 개인 디렉터리 정리를 확인한다.
  프로젝트와 공용 파일은 유지되어야 한다.

이 시험은 IDE, SSH, Portal API 또는 클러스터에 변경을 적용하지 않는다.

## K3s와 관리형 NFS 실환경 검사

루트와 GitOps 저장소가 함께 있는 설치 서버에서 실행한다.
프로젝트 렌더러와 동일하게 `gitops/clusters/main/config/storage.yaml`과 `gitops/clusters/main/config/nfs.yaml`을 읽고 실제 StorageClass 두 개와 대조한다.
기본 대상은 로컬 `sudo -n k3s kubectl`이다. `PLATFORM_KUBECONFIG`가 설정되어 있으면 해당 파일의 현재 컨텍스트를 사용한다.
먼저 대상 노드와 StorageClass를 조회한다. 외부 NAS와 Retain 프로젝트 볼륨에서는 실행하지 않는다.

```sh
uv run --no-project --python 3.12 --with pyyaml python tests/workspace/k3s.py
```

검사 대상이 맞으면 같은 경로에서 아래 명령을 실행한다.

```sh
uv run --no-project --python 3.12 --with pyyaml python tests/workspace/k3s.py --run-test
```

노드 간 이동 검사는 위 명령 끝에 `--nodes 첫번째호스트명 두번째호스트명`을 붙인다.
노드 목록의 `kubernetes.io/hostname` 값을 사용한다. 지정하지 않으면 스케줄러가 선택한다.

- 임시 Namespace에 두 개인 홈(각 1Gi 요청), 프로젝트 PVC 한 개, 기존 공용 경로에 연결한 읽기 전용 정적 PV와 PVC를 생성한다. 공용 경로에서는 마운트 플래그만 검사한다.
- 두 Python Pod가 시작 시 직접 확인하므로 `kubectl exec`는 필요 없다. 별도 Traefik과 시험용 인증 Pod를 사용하며 호스트의 루프백으로만 포트 포워딩한다. 실제 사용자 계정이나 운영 Ingress를 변경하지 않는다.
- Pod에서 상대 Pod의 TCP 8000 또는 NFS 서버 TCP 2049로 직접 연결되면 실패한다. 노드 자체로 향하는 트래픽은 [NetworkPolicy의 예외](https://kubernetes.io/docs/concepts/services-networking/network-policies/)가 될 수 있다. 이때 호스트 방화벽과 CNI 정책을 검토하고 격리 검사를 생략하지 않는다.
- 임시 Namespace를 삭제하고, 테스트에서 만든 Retain 정적 PV 객체만 별도로 삭제한다. 동적 PV의 삭제를 기다린다. NFS 서버의 실제 하위 디렉터리 삭제 여부는 별도 확인한다. 강제 종료 또는 정리 실패 시 출력된 이름으로 잔여 리소스를 확인한다.
- 마지막 `PASS temporary namespace and PV cleanup`까지 확인한다. 이 검사는 합성 세션과 HTTP 서버를 사용한다. Portal의 실제 권한 회수, IDE 및 WebSocket 종료, 운영용 Deployment 제어는 별도 검증 대상이다.

클러스터 없이 스키마와 정리 로직만 확인할 수도 있다.

```sh
uv run --no-project --python 3.12 --with pyyaml --with kubernetes-validate python tests/workspace/test_k3s.py
```

인증 Pod 중단 검사에서는 Traefik의 인증 요청 제한 시간(30초)을 고려해 최대 40초 기다린다.
워크스페이스 응답 표시나 개인 파일 내용이 없는 HTTP 500만 통과한다. 연결 실패와 시간 초과는 검사 실패다.
실패하면 실제 응답 코드 또는 예외 이름과 게이트웨이 로그를 확인한다.
로컬 HTTP 회귀 검사는 `python3 tests/workspace/test_client.py`로 실행한다.

## 개발 이미지와 외부 연결

인터넷 허용 환경에서 IDE 터미널로 저장소의 `bash tests/workspace/development.sh`를 실행한다. 새 이미지는 Portal에서 Stop 후 Start로 적용한다. 샘플 공개 저장소를 HTTPS로 복제하고 임시 로컬 Git 저장소로 push한다. 별도 가상환경에 FastAPI와 Uvicorn을 설치하고 임의의 루프백 포트에서 응답을 검사한다. 종료 시 임시 디렉터리와 서버를 정리한다.

비공개 원격 저장소 쓰기는 이 검사에 포함하지 않는다. 개인별 HTTPS 인증으로 쓰기 가능한 개발 저장소에서 `git push --dry-run origin HEAD:refs/heads/workspace-check`를 실행하면 실제 브랜치 생성 없이 연결을 확인할 수 있다. 실제 쓰기 권한과 브랜치 규칙은 팀의 정상 변경 절차로 확인한다. 토큰을 URL이나 공유 폴더, 평문 Git 설정에 넣지 않는다.
