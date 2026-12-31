# 설계 결정 기록

형식: 날짜 / 결정 / 대안 / 이유 / 결과(나중에 채움)

| 날짜 | 결정 | 대안 | 이유 | 결과 |
|---|---|---|---|---|
| 2026-10-10 | 아이디어: 코딩 구조 학습 AI | 재입고 추적, 현상수배 숨바꼭질 등 | 실사용자(동기) 확보 용이, AI 평가 수치 확보 가능, 빠른 완성 가능 | |
| 2026-10-10 | 2.5D 렌더링 | 진짜 3D | 글자 가독성, 정확한 클릭, 개발 기간 | |
| 2026-10-10 | 문제 유형을 영향 범위 → 기능 추가 위치 순으로 도입 | 처음부터 LLM 문제 | 규칙 정답으로 채점 시스템을 먼저 검증 | |
| 2026-10-10 | Vite + React | Next.js | 서버 렌더링 불필요 | |
| 2026-10-10 | Postgres로 작업 큐·캐시 | Redis + RQ | 월 $5 제약, 서비스 수 축소 | |
| 2026-10-10 | 추출 규칙을 tree-sitter 쿼리로 공유 | 서버·브라우저 각자 구현 | 분석 결과 불일치 방지 | |
| 2026-10-10 | 코드 그래프 JSONB 통째 저장 | 노드·연결 테이블 | 불변, 통째로 읽음, 행 단위 조회 불필요 | |
| 2026-10-10 | 코드 원문 미저장, 커밋 SHA 고정 | 원문 저장 | DB 500MB 제한 | |
| 2026-10-10 | 1차에서 pgvector 제외 | pgvector | 그래프로 충분, 쓰지 않을 기술 | |
| 2026-10-10 | API JSON snake_case 통일, 타입 자동 생성 | camelCase 변환 계층 | 필드 이름 불일치 버그 유형 제거 | |
| 2026-10-10 | OpenAI 기본 mini, 단순 작업 nano | - | 기존 결제 계정, 비교 실험으로 최종 결정 | |
| 2026-10-13 | 정적 호스팅은 Cloudflare Pages | Vercel, Netlify | 무료, PR 미리보기 제공 | |
| 2026-10-13 | 타입 생성은 `npm run gen:api` 1개 + CI 최신 여부 검사 | 파일 감시 자동 생성 | 단순하고 확실함 | |
| 2026-10-13 | openapi-typescript(타입만) + openapi-fetch | orval 등 코드 생성기 | 변환 계층 없이 snake_case 그대로, 의존성 작음 | |
| 2026-10-13 | CORS는 `PAGES_PROJECT_NAME` 기반 정규식 + 로컬 5173만 허용 | 모든 pages.dev 허용 | PR 미리보기는 허용하고 다른 프로젝트는 거절. 이름에 점 금지로 정규식이 넓어지지 않게 함. 사용자 지정 도메인이 생기면 설정 추가 필요 | |
| 2026-10-13 | DB 풀은 lifespan에서만 생성, 설정값은 전부 기본값 있음 | import 시 연결 | import·OpenAPI 내보내기·CI가 DB 없이 돌아가야 함 | |
| 2026-10-13 | DB 없이도 앱은 뜨고 `/health`가 503 | 시작 시 실패 | Railway 헬스체크가 실패해 잘못된 배포로 교체되지 않음 | |
| 2026-10-13 | `AppError`를 `domain/errors.py`에 둠 | api 계층 | api에 두면 infrastructure → api 의존이 생겨 의존 방향 규칙 위반 | |
| 2026-10-13 | psycopg 3 + psycopg_pool | asyncpg, supabase-py | D1은 `select 1`만 사용. RLS용 사용자 토큰 접근 방식은 D2에서 결정 | |
| 2026-10-13 | Python 검사는 ruff + mypy(strict) | flake8·black·pyright | 린트·포맷 하나로, 타입 검사는 표준 도구 | |
| 2026-10-13 | 테스트 HTTP 클라이언트 httpx → httpx2 | httpx 유지 | Starlette가 httpx 사용을 deprecated로 경고 | |
| 2026-10-13 | oxlint 대신 eslint | Vite 템플릿 기본 oxlint | CLAUDE.md와 승인된 계획이 eslint | |
| 2026-10-13 | TypeScript 5.9 고정 | TypeScript 6 + `--legacy-peer-deps` | openapi-typescript 7.13의 peer가 `typescript ^5.x`. 지원 버전이 나오면 올림 | |
| 2026-10-13 | Tailwind·shadcn/ui는 D6으로 미룸 | D1에 도입 | D1 화면은 헬스 상태 한 줄. 디자인 규칙은 D6에 고정 | |
| 2026-10-13 | 공용 픽스처 양쪽 실행 CI 단계는 D11에 추가 | D1에 빈 단계 | D1에는 픽스처가 없음 | |
| 2026-10-13 | 백엔드 Docker 이미지 빌드와 컨테이너 기동(DB 없이 `/health` 503) 검사를 CI에 추가 | Railway 첫 빌드에 맡김 | 로컬에 Docker가 없어 배포 전에 CI에서 검증해야 함 | |
| 2026-10-14 | Cloudflare 빌드에서 `VITE_API_BASE_URL`이 없으면 빌드 실패 | 기본값 localhost로 빌드 | 변수 이름 오타로 조용히 localhost로 배포되어 원인 찾는 데 시간이 걸림 | |
| 2026-10-14 | `APP_ENV` 기본값을 production으로 | 기본값 development | 변수를 빠뜨리거나 이름을 틀려도 에러 detail(DB 호스트 등)이 운영에서 새지 않게 함 | |
| 2026-10-14 | 예상 못한 예외를 CORS 안쪽 미들웨어에서 ErrorResponse로 변환 | Starlette 기본 Exception 처리기 | 기본 처리기는 CORS 바깥에서 실행되어 500 응답을 브라우저가 막고 request_id가 사용자에게 안 보임 | |
| 2026-12-31 | 로컬 1인용으로 완성, 배포 중단 | Railway 유료 전환 | Railway 체험판 종료, 사용자 결정. 로그인 없이 OpenAI 키를 쓰므로 공개하면 안 되고 127.0.0.1에서만 연다 | |
| 2026-12-31 | Supabase Postgres → SQLite 파일 | 로컬 Postgres | 혼자 쓰는 프로그램에 DB 서버 설치가 필요 없음 | |
| 2026-12-31 | 코드 원문을 저장함 (2026-10-10 결정 변경) | 매번 GitHub에서 받기 | 500MB 제한이 사라졌고, 편집기와 재분석이 인터넷 없이 동작함 | |
| 2026-12-31 | 배포 파일과 CI docker 잡 제거 | 남겨 두기 | 쓰지 않는 코드. `d1-project-setup`에서 되살릴 수 있음 | |
| 2026-12-31 | 테스트 시작 시 `OPENAI_API_KEY` 등 환경변수를 비움 | 테스트마다 가짜 주입 | 셸에 있던 실제 키로 테스트가 OpenAI를 호출한 일이 있었음 | |
| 2026-12-31 | 지도는 SVG로 그림 | Canvas | 클릭과 접근성을 브라우저가 처리. 1,257개 파일 저장소에서 선택 반응 약 0.4초 | |
| 2026-12-31 | 전체 보기는 폴더 카드, 누른 폴더 하나만 파일로 펼침 | 모든 파일을 한 화면에 축소 | 파일 948개 저장소에서 글자가 1~2px가 되어 읽을 수 없었음(사용자 피드백). 층마다 카드 6개까지로 합쳐 저장소 크기와 상관없이 읽힘. 배치가 단순해져 elkjs 제거 | |

## 범위 밖 개선 후보
(에이전트와 작업 중 떠오른 개선 아이디어를 여기에 적고, 범위 회의 때 판단한다)
- (D1 리뷰) CI 액션을 커밋 SHA로 고정, gitleaks 기대 sha256을 워크플로에 직접 적기 — 공급망 고정 강화
- (D1 리뷰) Dockerfile 베이스 이미지(`python:3.12-slim`, `ghcr.io/astral-sh/uv`)를 다이제스트로 고정
- (D1 리뷰) `AppError.status_code`는 HTTP 개념이 domain에 들어온 것. D2에서 domain 에러가 늘면 상태 코드 매핑을 api로 옮길지 결정
- (D1 리뷰) 운영에서 `/docs`, `/openapi.json` 공개 여부 결정 (현재 공개, 노출 정보는 적음)
- (D1 리뷰) 테스트 보강: 405 경로, 줄바꿈이 든 X-Request-ID, `vite.config.ts`의 CF_PAGES 빌드 검사
- (로컬 완성) 편집 내용 저장, 오래된 분석 정리, 좁은 화면 대응, 큰 저장소(파일 1,000개 이상)에서 선택 반응 속도 개선
