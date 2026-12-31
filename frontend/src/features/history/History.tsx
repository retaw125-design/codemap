import { useCallback, useEffect, useState } from 'react'
import {
  api,
  toApiError,
  unwrap,
  type ApiError,
  type AttemptRecord,
  type QuestionType,
} from '../../api/client'
import { linkTo } from '../../router'
import { ErrorNote } from '../../ui/ErrorNote'
import { Header } from '../../ui/Header'
import { percent, TYPE_NAMES } from '../../ui/labels'

type Average = { type: QuestionType; count: number; score: number }

function averages(attempts: AttemptRecord[]): Average[] {
  return (Object.keys(TYPE_NAMES) as QuestionType[]).flatMap((type) => {
    const scores = attempts
      .filter((attempt) => attempt.type === type)
      .map((attempt) => attempt.location_score)
    if (!scores.length) return []
    const sum = scores.reduce((total, score) => total + score, 0)
    return { type, count: scores.length, score: sum / scores.length }
  })
}

/** 서버(SQLite)는 UTC를 시간대 표시 없이 준다. */
function dateOf(text: string) {
  return new Date(`${text.replace(' ', 'T')}Z`).toLocaleString('ko-KR', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
}

export function History() {
  const [attempts, setAttempts] = useState<AttemptRecord[]>()
  const [error, setError] = useState<ApiError>()

  const load = useCallback(() => {
    unwrap(api.GET('/api/attempts')).then(
      (list) => {
        setAttempts(list)
        setError(undefined)
      },
      (reason: unknown) => setError(toApiError(reason)),
    )
  }, [])
  useEffect(load, [load])

  const byType = averages(attempts ?? [])
  const weakest = [...byType].sort((a, b) => a.score - b.score)[0]

  return (
    <div className="flex min-h-full flex-col">
      <Header />
      <main className="mx-auto w-full max-w-3xl px-6 py-12">
        <h1 className="text-2xl font-bold">풀이 기록</h1>
        {error && (
          <div className="mt-4">
            <ErrorNote error={error} onRetry={load} />
          </div>
        )}
        {attempts?.length === 0 && (
          <p className="text-soft mt-3">
            아직 푼 문제가 없습니다. 지도를 열고 문제 탭에서 시작해 보세요.
          </p>
        )}
        {byType.length > 0 && (
          <dl className="mt-6 flex flex-wrap gap-x-12 gap-y-4">
            {byType.map(({ type, count, score }) => (
              <div key={type}>
                <dt className="text-soft">
                  {TYPE_NAMES[type]} {count}번
                </dt>
                <dd className="text-2xl font-bold tabular-nums">
                  {percent(score)}
                </dd>
              </div>
            ))}
            {byType.length > 1 && weakest && (
              <div>
                <dt className="text-soft">더 연습할 유형</dt>
                <dd className="text-lamp text-2xl font-bold">
                  {TYPE_NAMES[weakest.type]}
                </dd>
              </div>
            )}
          </dl>
        )}
        <ul className="divide-line border-line mt-8 divide-y border-y empty:hidden">
          {attempts?.map((attempt) => (
            <li key={attempt.id}>
              <a
                {...linkTo(`/map/${attempt.analysis_id}`)}
                className="hover:bg-panel flex gap-4 px-2 py-3"
              >
                <span className="min-w-0 flex-1">
                  {attempt.prompt}
                  <span className="text-soft mt-1 block text-xs">
                    {attempt.owner}/{attempt.name}, {dateOf(attempt.created_at)}
                  </span>
                </span>
                <span className="text-right tabular-nums">
                  위치 {percent(attempt.location_score)}
                  {attempt.reason_score !== null && (
                    <span className="text-soft block">
                      이유 {percent(attempt.reason_score)}
                    </span>
                  )}
                </span>
              </a>
            </li>
          ))}
        </ul>
      </main>
    </div>
  )
}
