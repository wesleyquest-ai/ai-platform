# K3s backup

백업 방법은 datastore에 따라 다릅니다.

- 단일 서버 기본 SQLite: `db/` 디렉터리와 server token을 함께 백업
- embedded etcd: `k3s etcd-snapshot` 사용
- 외부 datastore: 해당 데이터베이스의 백업 도구 사용

SQLite 예제:

```bash
sudo ./ops/backup/k3s/backup-sqlite.sh /mnt/off-node-backups/k3s
```

스크립트는 일관된 SQLite 복사본을 위해 K3s를 잠시 중지합니다. 생성된 파일을 반드시 노드 외부로 복제하고 복구 리허설을 수행하세요.

