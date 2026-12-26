# FastAPI 서비스

Python 3.12, FastAPI, uvicorn을 사용하는 단일 HTTP 서비스입니다. 앱 코드는 `app/`, 이미지 구성은 `Dockerfile`, 실행 검사는 `tests/`에서 수정합니다.

## 로컬 개발

```bash
uv sync --locked
uv run --locked uvicorn app.main:app --reload --host 127.0.0.1 --port 8000
```

다른 터미널에서 같은 저장소로 이동해 `uv run --locked python tests/test_api.py`를 실행합니다. 새 패키지는 `uv add`로 추가하고 pyproject.toml과 uv.lock을 함께 커밋합니다.

## 이미지 검사

Docker가 있는 개발 장비에서 아래 명령을 사용합니다. Workspace에는 Docker 소켓이 필요 없습니다.

```bash
docker build --platform linux/amd64 -t my-api:check .
bash tests/check.sh my-api:check
```

검사에서는 UID 10001로 컨테이너를 시작하고 읽기 전용 루트와 외부 네트워크가 없는 상태로 GET /health와 GET / 응답을 확인합니다. 기본 동작을 바꾸면 테스트도 갱신합니다. 외부 DB 등이 필요한 경우에는 CI 전용 테스트 설정을 사용합니다. 비밀번호와 운영 Secret을 이미지에 넣지 않습니다.

## 첫 배포

1. GitHub에서 비어 있는 앱 저장소를 준비합니다. `git remote -v`에 origin이 없으면 `git remote add origin <저장소-URL>`로 연결합니다. GitHub Actions에서 공통 워크플로 호출과 해당 저장소의 GHCR 패키지 발행이 허용돼야 합니다.
2. 초기 파일을 검토하고 main에 푸시합니다.

   ```bash
   git add .
   git diff --cached --stat
   git commit -m "Initialize FastAPI service"
   git push -u origin main
   ```

3. Actions → Service CI의 실행 요약에서 Repository와 Digest를 확인합니다. 저장소 이름이 이미지 경로가 됩니다. 예를 들어 GitHub의 org/my-api는 ghcr.io/org/my-api에 발행됩니다. 비공개 이미지의 경우 관리자가 포털의 서비스 레지스트리 허용 범위와 패키지 읽기 권한을 확인합니다.
4. Portal → Projects → 대상 프로젝트 → Deployments → Register service에서 Development를 선택합니다. 이미지 저장소와 버전을 선택하고 포트 8000, 기본 접근 Internal로 등록합니다. Git 링크는 선택 항목입니다.
5. 개발에서 정상 동작을 확인한 후 Promote로 승격합니다. 운영 HTTP readiness 경로는 `/health`로 지정합니다. 운영용 환경변수와 Secret을 별도로 설정합니다.

## 변경 배포

PR에서는 빌드와 테스트만 수행합니다. main 푸시 또는 main의 수동 실행은 검사를 통과한 이미지를 커밋 SHA 태그로 GHCR에 발행합니다. 이 템플릿은 발행 시점에 main의 최신 커밋이면 같은 이미지를 `dev` 태그로도 발행합니다. 개발 서비스의 Settings → Automatic development deployment에서 `dev`를 입력하고 Verify tag and enable을 누릅니다. 활성화 시점의 digest는 기준값으로만 저장합니다. 이후 태그가 변경되면 포털이 해당 digest를 개발에 자동 배포합니다. 현재 태그의 버전을 즉시 적용하려면 Deploy에서 직접 선택하세요. 운영 승격은 Promote로 진행합니다.

기존 GitHub 앱은 이 템플릿의 공통 워크플로 참조와 publish 작업의 `development_tag: true`, `concurrency` 설정을 함께 확인합니다. 다른 CI는 검증된 기본 브랜치 이미지에 고정 커밋 태그와 이동하는 개발 태그를 함께 발행합니다. 예를 들어 아래는 테스트가 완료된 로컬 이미지를 사용하는 단계입니다.

```bash
docker tag "$TESTED_IMAGE" "$IMAGE_REPOSITORY:dev"
docker push "$IMAGE_REPOSITORY:dev"
```

개발 태그 쓰기 권한은 신뢰하는 CI에만 부여하고 최신 기본 브랜치 커밋만 순서대로 발행합니다. CI는 GitOps를 직접 수정하지 않습니다.

`.github/workflows/image.yaml`은 공통 워크플로 버전을 커밋 SHA로 고정합니다. 변경을 검토한 뒤 두 호출의 SHA를 함께 갱신합니다. [GitHub Actions 재사용 안내](https://docs.github.com/en/actions/how-tos/reuse-automations/reuse-workflows)
