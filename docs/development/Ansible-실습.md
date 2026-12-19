# 선택 실습 · 설치할 서버 확인하기

[목차](../매뉴얼/README.md) · 실제 설치를 시작하려면 [첫 서버에서 설치하기](../매뉴얼/로컬-설치.md)로 이동하세요.

이 실습은 예제 파일로 서버 목록만 확인합니다. 서버 접속이나 관리자 권한은 필요 없습니다. [uv](https://docs.astral.sh/uv/getting-started/installation/)가 설치된 PC의 ai-platform 폴더에서 실행하세요. 처음에는 인터넷 연결이 필요합니다.

## 서버 목록 보기

설치할 서버 목록을 **인벤토리**라고 합니다.

```bash
cd foundation
uvx --python 3.12 --from 'ansible-core>=2.20,<2.21' ansible-inventory \
  -i inventories/development/hosts.example.yaml --graph
```

| 그룹 | 예제 서버 | 역할 |
|---|---|---|
| `k3s_servers` | `onprem-node-01` | 클러스터를 관리하는 제어면 |
| `k3s_agents` | `onprem-node-02` | 앱을 실행하는 워커 |

## 작업별 대상 확인하기

같은 터미널에서 실행합니다. **두 명령 모두 `--list-hosts`를 유지하세요.** 이 옵션은 작업을 실행하지 않고 대상만 보여 줍니다.

```bash
uvx --python 3.12 --from 'ansible-core>=2.20,<2.21' ansible-playbook \
  -i inventories/development/hosts.example.yaml \
  ansible/playbooks/install-k3s.yaml --list-hosts
```

```bash
uvx --python 3.12 --from 'ansible-core>=2.20,<2.21' ansible-playbook \
  -i inventories/development/hosts.example.yaml \
  ansible/playbooks/join-agents.yaml --list-hosts
```

첫 명령에 `onprem-node-01`, 두 번째 명령에 `onprem-node-02`가 나오면 실습 완료입니다.
