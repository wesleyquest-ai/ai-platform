# K3s

Phase 1은 단일 서버와 기본 SQLite datastore를 사용합니다. 설치 버전은 `scripts/install.sh`에 고정되어 있으며 `K3S_VERSION`으로 명시적으로 덮어쓸 수 있습니다.

```bash
sudo ./infrastructure/k3s/scripts/install.sh
```

설치 설정은 `config/server.yaml`이 `/etc/rancher/k3s/config.yaml`로 복사됩니다. 현재 주요 설정은 다음과 같습니다.

- Kubernetes Secret 저장 시 encryption at rest 활성화
- kubeconfig 권한 `0640`
- `local-path` 데이터 위치 명시

단일 서버 기본 SQLite 구성은 HA가 아닙니다. 여러 server node를 사용하려면 SQLite를 사용할 수 없으며 embedded etcd 또는 외부 datastore 설계가 필요합니다.

## 확인

```bash
sudo k3s kubectl get nodes
sudo systemctl status k3s
```

일반 사용자로 `kubectl`을 사용할 때는 조직의 권한 정책에 맞게 kubeconfig를 별도로 구성하세요. `/etc/rancher/k3s/k3s.yaml`을 무조건 넓은 권한으로 공개하지 않습니다.

## 업그레이드

1. 릴리스 노트와 호환성을 확인합니다.
2. PostgreSQL, MinIO 및 K3s datastore를 외부 위치에 백업합니다.
3. `K3S_VERSION`을 명시해 테스트 환경에서 먼저 업그레이드합니다.
4. smoke test를 통과한 버전만 운영에 반영합니다.

