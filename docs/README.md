# AI Platform 문서

처음 설치한다면 [설치 매뉴얼](매뉴얼/README.md)을 열고, 이미 설치했다면 [상태 점검](매뉴얼/설치-검증.md)을 실행하세요.

| 목적 | 문서 |
|---|---|
| 포털 배포 | [포털 테스트와 배포](매뉴얼/포털-배포.md) |
| 운영 점검 | [플랫폼 운영](매뉴얼/플랫폼-운영.md) · [오류 해결](매뉴얼/설치-검증.md) |
| 공통 PostgreSQL 전환 | [설치와 계정 이전](매뉴얼/공통-PostgreSQL.md) · [포털·Airflow 초기화](매뉴얼/포털-Airflow-초기화.md) · [NFS 경로 이전](매뉴얼/NFS-경로-이전.md) |
| 설치와 운영 | [로컬](매뉴얼/로컬-설치.md) · [원격](매뉴얼/원격-설치.md) · [백업과 재구축](매뉴얼/재구축.md) · [노드 관리](operations/노드-관리.md) · [Ansible 상세 설정](operations/K3s-상세-구축.md) |
| 플랫폼 설계 | [전체 설계](설계문서.md) · [이름 규칙](architecture/네이밍-규칙.md) · [스토리지](architecture/스토리지.md) · [워크스페이스](architecture/워크스페이스.md) |
| 포털 | [설계](architecture/포털.md) · [프로젝트와 자원](architecture/포털-프로젝트.md) · [서비스 배포](architecture/포털-서비스-배포.md) · [사용자 권한](architecture/포털-사용자-권한.md) · [개발](../portal/README.md) |
| 개발과 배포 | [Ansible 실습](development/Ansible-실습.md) · [Foundation](../foundation/README.md) · [설치 이미지](../foundation/installer/README.md) · [GitLab 전환](development/GitLab-전환.md) |

## 현재 범위

- 기존 단일 서버에서 Argo CD 앱 14개의 동기화와 상태를 확인했습니다. 새 프로젝트 생성부터 배포까지는 별도 검증 대상입니다.
- 신규 서버 설치, 원격 전체 설치, 실제 워커 추가는 별도 장비에서 검증해야 합니다.
- [Portal 개인 개발환경](architecture/워크스페이스.md)
- [공용 서비스와 파이프라인](architecture/공용-서비스.md) — DataOps·MLOps·LLMOps 설계와 Airflow 로컬 검증 절차입니다.
