# HANDOFF — 로컬 1인용 완성 상태 (2026-12-31)

브랜치: `d2-d20-release` (`d1-project-setup`에서 갈라짐). main에는 아직 병합하지 않았다. 병합은 사용자 승인 후에 한다.

## 방향 변경
Railway 체험판이 끝나 사용자가 "로컬에서 혼자 쓰는 쪽으로 완성"하기로 했다. `docs/01`~`07`은 배포형 서비스를 가정한 원래 계획이다.
서로 다르면 이 문서와 `docs/decision-log.md`의 2026-12-31 항목이 우선한다.

## 구성
- 실행: `start.command` → 화면 빌드(코드가 바뀐 경우만) → `uvicorn`이 127.0.0.1:8420에서 API와 화면을 함께 제공
- 저장: `backend/data/codemap.db` (SQLite). 분석 결과, 코드 원문, 문제, 풀이 기록, AI 호출 기록
- 분석: API가 작업을 등록하면 `app/worker.py`가 분석마다 별도 프로세스를 띄워 파싱한다
- 화면의 실시간 재분석은 `frontend/src/analysis/`가 같은 쿼리로 처리하고, `shared/fixtures`로 서버 결과와 같은지 확인한다

## 하지 않은 것
로그인, Sentry, 주간 백업, LLM 응답 캐시, 호출 비용 계산, 30일 지난 그래프 정리, 편집 내용 저장, 비공개 저장소, 모바일 화면.
`human_grades` 평가(AI 채점과 사람 채점의 일치도)는 사람이 직접 채점해야 해서 남겨 두었다.

## 예전 배포
Railway 주소는 2026-12-31 확인 때 이미 404였다. Cloudflare Pages(codemap-bq7)와 Supabase 프로젝트는 건드리지 않았다. 더는 쓰지 않으므로 지울지는 사용자가 정한다.
배포 파일(`Dockerfile`, `railway.json`, psycopg 코드)은 `d1-project-setup` 브랜치에 남아 있다.
