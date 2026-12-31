import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import App from './App'

type Reply = { status?: number; body: unknown }
const requests: Request[] = []

/** "GET /api/analyses" → 응답 */
function serve(replies: Record<string, Reply>) {
  vi.stubGlobal('fetch', (request: Request) => {
    requests.push(request)
    const key = `${request.method} ${new URL(request.url).pathname}`
    const reply = replies[key]
    if (!reply) return Promise.reject(new TypeError(`Failed to fetch ${key}`))
    return Promise.resolve(
      new Response(JSON.stringify(reply.body), {
        status: reply.status ?? 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    )
  })
}

const analysis = {
  id: 7,
  owner: 'me',
  name: 'app',
  commit_sha: 'abcdef0123',
  status: 'done',
  error_code: null,
  error_message: null,
  file_count: 12,
  failed_count: 0,
  created_at: '2026-12-31 00:00:00',
  queue_position: 0,
}

beforeEach(() => {
  requests.length = 0
  window.history.replaceState(null, '', '/')
})
afterEach(() => vi.unstubAllGlobals())

describe('첫 화면', () => {
  it('최근에 본 지도를 보여준다', async () => {
    serve({ 'GET /api/analyses': { body: [analysis] } })
    render(<App />)
    const link = await screen.findByRole('link', { name: /me\/app/ })
    expect(link).toHaveAttribute('href', '/map/7')
    expect(link).toHaveTextContent('파일 12개')
  })

  it('처음이면 예시 저장소를 보여준다', async () => {
    serve({ 'GET /api/analyses': { body: [] } })
    render(<App />)
    expect(
      await screen.findByRole('button', { name: 'Kludex/starlette' }),
    ).toBeInTheDocument()
  })

  it('거절되면 서버의 안내와 요청 번호를 보여주고 다시 입력할 수 있다', async () => {
    serve({
      'GET /api/analyses': { body: [] },
      'POST /api/analyses': {
        status: 422,
        body: {
          code: 'ANALYSIS_REPO_TOO_LARGE',
          message: '저장소가 너무 커서 분석할 수 없습니다.',
          request_id: 'req-123',
        },
      },
    })
    render(<App />)
    fireEvent.change(screen.getByLabelText('GitHub 저장소 주소'), {
      target: { value: 'a/b' },
    })
    fireEvent.click(screen.getByRole('button', { name: '지도 만들기' }))
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('저장소가 너무 커서')
    expect(alert).toHaveTextContent('req-123')
    expect(screen.getByRole('button', { name: '지도 만들기' })).toBeEnabled()
    const sent = requests.find((request) => request.method === 'POST')
    expect(await sent?.json()).toEqual({ repo_url: 'a/b' })
  })

  it('서버가 꺼져 있으면 무엇을 확인할지 알려준다', async () => {
    serve({})
    render(<App />)
    expect(await screen.findByRole('alert')).toHaveTextContent(
      '실행 창이 켜져 있는지',
    )
  })
})

describe('풀이 기록', () => {
  it('유형별 평균과 더 연습할 유형을 보여준다', async () => {
    window.history.replaceState(null, '', '/history')
    const attempt = (id: number, type: string, score: number) => ({
      id,
      analysis_id: 7,
      owner: 'me',
      name: 'app',
      type,
      prompt: `문제 ${id}`,
      location_score: score,
      reason_score: null,
      created_at: '2026-12-31 00:00:00',
    })
    serve({
      'GET /api/attempts': {
        body: [
          attempt(3, 'feature_location', 0.2),
          attempt(2, 'impact', 1),
          attempt(1, 'impact', 0.5),
        ],
      },
    })
    render(<App />)
    expect(await screen.findByText('영향 범위 2번')).toBeInTheDocument()
    expect(screen.getByText('75점')).toBeInTheDocument()
    expect(screen.getByText('더 연습할 유형').parentElement).toHaveTextContent(
      '기능 추가 위치',
    )
  })
})

it('없는 주소면 첫 화면으로 안내한다', () => {
  window.history.replaceState(null, '', '/nope')
  serve({})
  render(<App />)
  expect(screen.getByRole('link', { name: '첫 화면' })).toBeInTheDocument()
})
