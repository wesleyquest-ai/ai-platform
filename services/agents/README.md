# Agents

AI Platform에서 독립적으로 배포되는 여러 agent runtime을 두는 경계입니다.

```text
services/agents/
├── <metadata-agent-name>/
├── <mlops-agent-name>/
└── <cross-domain-agent-name>/
```

Agent는 Metadata에만 종속되지 않습니다. 각 agent가 독립 application image,
runtime lifecycle, resource, scaling 또는 보안 경계를 가질 때 이름별 하위
디렉터리를 만듭니다. Prefect가 한 번 실행하고 종료하는 작업은 agent라는
이름을 사용하더라도 `workflows/<domain>`에 두는 것이 우선입니다.

여러 agent가 공유하는 Metadata 도메인 로직은
`packages/metadata-capabilities`에 두며 agent 디렉터리끼리 직접 코드를
복사하지 않습니다.
