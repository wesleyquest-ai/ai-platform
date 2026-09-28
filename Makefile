SHELL := /usr/bin/env bash
.DEFAULT_GOAL := help

ENV ?= prod
STACK ?= mlops
WORKFLOW ?= training
WORKFLOW_DOMAIN ?= mlops
COMPOSE_ENV ?= deploy/environments/local/compose.env
COMPOSE_FILE ?= deploy/compose/stacks/$(STACK).yaml
KUBERNETES_DIR ?= deploy/kubernetes
KUBECTL ?= kubectl
HELMFILE ?= helmfile
DOCKER_COMPOSE ?= docker compose

.PHONY: help check-tools check-diff-plugin k3s-install compose-secrets-init compose-check compose-up compose-down compose-status compose-logs compose-smoke-test compose-workflow-deploy base-apply deps diff deploy destroy status logs port-forward validate smoke-test workflow-deploy

help: ## 사용 가능한 명령 표시
	@awk 'BEGIN {FS = ":.*## "; printf "Usage: make <target> [STACK=mlops] [ENV=prod] [WORKFLOW_DOMAIN=mlops] [WORKFLOW=training]\n\n"} /^[a-zA-Z0-9_-]+:.*## / {printf "  %-20s %s\n", $$1, $$2}' $(MAKEFILE_LIST)

check-tools: ## 배포에 필요한 CLI 확인
	@for tool in $(KUBECTL) helm $(HELMFILE); do command -v $$tool >/dev/null || { echo "missing tool: $$tool"; exit 1; }; done

check-diff-plugin:
	@helm plugin list 2>/dev/null | awk 'NR > 1 {print $$1}' | grep -qx diff || { echo "helm-diff plugin is required for helmfile apply/diff"; exit 1; }

k3s-install: ## 고정된 버전의 단일 서버 K3s 설치
	./infrastructure/k3s/scripts/install.sh

compose-secrets-init: ## 로컬 Compose용 환경변수와 Secret 생성
	./ops/scripts/init-compose-env.sh

compose-check: ## 로컬 Compose 설정 렌더링 검증
	@test -f $(COMPOSE_ENV) || { echo "Initialize Compose secrets first: make compose-secrets-init"; exit 1; }
	$(DOCKER_COMPOSE) --env-file $(COMPOSE_ENV) -f $(COMPOSE_FILE) config --quiet

compose-up: compose-check ## 로컬 플랫폼을 Docker Compose로 빌드/시작
	$(DOCKER_COMPOSE) --env-file $(COMPOSE_ENV) -f $(COMPOSE_FILE) up --build -d

compose-down: ## 로컬 Compose 컨테이너 종료(볼륨 유지)
	$(DOCKER_COMPOSE) --env-file $(COMPOSE_ENV) -f $(COMPOSE_FILE) down

compose-status: ## 로컬 Compose 상태 확인
	$(DOCKER_COMPOSE) --env-file $(COMPOSE_ENV) -f $(COMPOSE_FILE) ps

compose-logs: ## 로컬 Compose 로그 확인
	$(DOCKER_COMPOSE) --env-file $(COMPOSE_ENV) -f $(COMPOSE_FILE) logs -f --tail=200

compose-smoke-test: ## 로컬 Compose 서비스 health 확인
	./ops/scripts/compose-smoke-test.sh $(COMPOSE_ENV) $(COMPOSE_FILE)

compose-workflow-deploy: ## Compose Docker worker에 workflow 빌드/등록
	@test -f $(COMPOSE_ENV) || { echo "Initialize Compose secrets first: make compose-secrets-init"; exit 1; }
	$(DOCKER_COMPOSE) --env-file $(COMPOSE_ENV) -f $(COMPOSE_FILE) exec \
		prefect-worker mkdir -p /workspace/workflows/$(WORKFLOW_DOMAIN)/$(WORKFLOW)
	$(DOCKER_COMPOSE) --env-file $(COMPOSE_ENV) -f $(COMPOSE_FILE) cp \
		workflows/$(WORKFLOW_DOMAIN)/$(WORKFLOW)/. prefect-worker:/workspace/workflows/$(WORKFLOW_DOMAIN)/$(WORKFLOW)
	$(DOCKER_COMPOSE) --env-file $(COMPOSE_ENV) -f $(COMPOSE_FILE) exec \
		-e WORKFLOW_IMAGE=ai-platform-$(WORKFLOW) \
		-w /workspace/workflows/$(WORKFLOW_DOMAIN)/$(WORKFLOW) prefect-worker \
		prefect --no-prompt deploy --prefect-file prefect.compose.yaml --all

base-apply: check-tools ## Namespace 등 선행 K8s 리소스 적용
	$(KUBECTL) apply -k $(KUBERNETES_DIR)/base

deps: check-tools ## Helm chart dependency와 lock 갱신
	cd $(KUBERNETES_DIR) && $(HELMFILE) --environment $(ENV) deps

diff: check-tools check-diff-plugin ## 배포 변경사항 확인
	@test -f deploy/environments/$(ENV)/secrets.enc.yaml || { echo "Initialize encrypted secrets first. See docs/development.md"; exit 1; }
	cd $(KUBERNETES_DIR) && $(HELMFILE) --environment $(ENV) diff

deploy: check-tools check-diff-plugin base-apply ## 플랫폼 배포/업데이트
	@test -f deploy/environments/$(ENV)/secrets.enc.yaml || { echo "Initialize encrypted secrets first. See docs/development.md"; exit 1; }
	cd $(KUBERNETES_DIR) && $(HELMFILE) --environment $(ENV) apply

destroy: check-tools ## Helm release 제거(PVC는 유지)
	cd $(KUBERNETES_DIR) && $(HELMFILE) --environment $(ENV) destroy

status: ## 플랫폼 상태 확인
	$(KUBECTL) get nodes
	$(KUBECTL) get pods,pvc,ingress -n ai-platform
	$(KUBECTL) get jobs,pods -n ai-jobs

logs: ## 주요 서비스 최근 로그 확인
	./ops/scripts/logs.sh

port-forward: ## Prefect, MLflow, MinIO 로컬 접근 시작
	./ops/scripts/port-forward.sh

validate: ## 소스와 배포 파일 정적 검증
	./ops/scripts/validate.sh

smoke-test: ## 배포된 서비스 health 확인
	./ops/scripts/smoke-test.sh

workflow-deploy: ## 선택한 Prefect workflow 이미지 빌드/등록
	cd workflows/$(WORKFLOW_DOMAIN)/$(WORKFLOW) && prefect deploy --all
