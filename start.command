#!/bin/zsh
# CodeMap 실행: Finder에서 두 번 누르거나 터미널에서 ./start.command
# 처음 한 번은 필요한 것을 내려받느라 오래 걸린다. 끄려면 이 창에서 Control+C.
set -e
cd "${0:A:h}"
export PATH="$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"

# 요금이 나오는 AI 기능은 backend/.env에 키를 직접 적었을 때만 켠다.
unset OPENAI_API_KEY

port="${CODEMAP_PORT:-8420}"
url="http://localhost:$port"

fail() { print -u2 "\n$1"; read -sk "?아무 키나 누르면 닫힙니다."; exit 1 }

if curl -sf -m 2 "$url/health" 2>/dev/null | grep -q '"database"'; then
  print "CodeMap이 이미 켜져 있습니다. $url"
  open "$url"
  exit 0
fi

command -v uv >/dev/null || fail "uv가 필요합니다. https://docs.astral.sh/uv/ 에서 설치한 뒤 다시 실행해 주세요."
command -v npm >/dev/null || fail "Node.js 24 이상이 필요합니다. https://nodejs.org 에서 설치한 뒤 다시 실행해 주세요."

print "준비하는 중입니다…"
(cd backend && uv sync --locked --no-dev --quiet --inexact) || fail "백엔드 준비에 실패했습니다. 위 내용을 확인해 주세요."

# 화면은 코드가 바뀌었을 때만 다시 만든다.
dist=frontend/dist/index.html
if [[ ! -f $dist ]] || [[ -n $(find frontend/src frontend/public frontend/index.html frontend/package-lock.json frontend/vite.config.ts shared -newer $dist -print -quit) ]]; then
  (cd frontend && npm ci --ignore-scripts --silent && VITE_API_BASE_URL= npm run build --silent) || fail "화면을 만드는 데 실패했습니다. 위 내용을 확인해 주세요."
fi

(until curl -sf -m 1 "$url/health" >/dev/null; do sleep 0.3; done; print "\nCodeMap이 켜졌습니다. $url"; [[ -n $CODEMAP_NO_OPEN ]] || open "$url") &
opener=$!
trap 'kill $opener 2>/dev/null || true' EXIT

cd backend
# 이 컴퓨터에서만 열린다.
.venv/bin/uvicorn app.main:app --host 127.0.0.1 --port "$port" --log-level warning || fail "서버가 꺼졌습니다. 다른 프로그램이 $port 포트를 쓰고 있다면 CODEMAP_PORT를 바꿔 실행해 주세요."
