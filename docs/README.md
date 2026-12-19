# AI Platform 문서

처음 설치한다면 [설치 매뉴얼](매뉴얼/README.md)을 열고, 이미 설치했다면 [상태 점검](매뉴얼/설치-검증.md)을 실행하세요.

| 목적 | 문서 |
|---|---|
| 설치와 운영 | [로컬](매뉴얼/로컬-설치.md) · [원격](매뉴얼/원격-설치.md) · [백업과 재구축](매뉴얼/재구축.md) · [노드 관리](operations/노드-관리.md) · [Ansible 상세 설정](operations/K3s-상세-구축.md) |
| 플랫폼 설계 | [전체 설계](설계문서.md) · [이름 규칙](architecture/네이밍-규칙.md) · [스토리지](architecture/스토리지.md) · [워크스페이스](architecture/워크스페이스.md) |
| 포털 | [설계](architecture/포털.md) · [사용자 권한](architecture/포털-사용자-권한.md) · [개발](../portal/README.md) |
| 개발과 배포 | [Ansible 실습](development/Ansible-실습.md) · [Foundation](../foundation/README.md) · [설치 이미지](../foundation/installer/README.md) · [GitLab 전환](development/GitLab-전환.md) |

## 현재 범위

- 기존 단일 서버에서 기본 서비스의 `PASS platform`을 확인했습니다.
- 신규 서버 설치, 원격 전체 설치, 실제 워커 추가는 별도 장비에서 검증해야 합니다.
- Coder는 선택 구성입니다. 기본 검사와 별도로 `./platform-installer verify coder`를 실행하세요.
- DataOps, MLOps, LLMOps는 향후 개발 대상입니다.
