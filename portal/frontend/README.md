# 포털 프론트엔드

Node.js 22를 권장합니다. [개발 서버 실행](../../docs/development/포털-개발.md) 후 아래 경로를 기준으로 변경합니다.

- [메뉴](src/config/navigation.ts)와 [라우터](src/app/router.tsx)에서 노출 조건과 직접 접근 경로를 함께 확인합니다.
- [공통 컴포넌트](src/components/common/)에서 검색, 필터, 페이지 이동, 로딩과 오류 표시를 공유합니다.
- [기능 모듈](src/features/)에서 API 요청과 화면 상태를 관리합니다. 권한은 서버에서도 검사합니다.

## 브라우저 회귀 테스트

`portal/frontend`에서 실행합니다.

```bash
npm ci
npm run check
npx playwright install --with-deps --only-shell chromium
npm run test:e2e
```

Playwright는 빌드 결과를 로컬에서 실행합니다. [응답 모형](e2e/portal-fixture.ts)을 사용하는 테스트와 운영 SSO 점검은 별도로 진행합니다. 메뉴 변경 시 데스크톱과 모바일에서 키보드 탐색, 뒤로 가기, 필터 복원과 권한별 접근을 확인합니다.

화면은 [shadcn/ui dashboard-01](https://ui.shadcn.com/blocks/dashboard)을 기반으로 합니다. [원본 라이선스](SHADCN-LICENSE.md)를 유지합니다.
