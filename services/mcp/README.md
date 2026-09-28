# MCP servers

AI Platform에서 독립적으로 배포되는 여러 MCP server를 두는 경계입니다.

```text
services/mcp/
├── <openmetadata-server>/
├── <mlops-server>/
└── <platform-server>/
```

각 MCP server가 독립 application image, network exposure, authentication,
scaling 또는 release lifecycle을 가질 때 이름별 하위 디렉터리를 만듭니다.
단순 MCP adapter가 기존 API와 같은 lifecycle을 사용한다면 별도 server를
만들지 않고 기존 service 내부 모듈로 유지할 수 있습니다.

MCP server는 domain logic을 소유하지 않습니다. Metadata capability는
`packages/metadata-capabilities`, workflow orchestration은
`workflows/<domain>`에서 관리합니다.
