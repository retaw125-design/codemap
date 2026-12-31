import { useEffect, useState } from 'react'
import type { Graph } from '../../analysis/types'
import {
  api,
  toApiError,
  unwrap,
  type Analysis,
  type ApiError,
} from '../../api/client'
import { navigate } from '../../router'
import { ErrorNote } from '../../ui/ErrorNote'
import { Header } from '../../ui/Header'
import { Workspace } from './Workspace'

const POLL_MS = 1000

export default function MapPage({ analysisId }: { analysisId: number }) {
  const [analysis, setAnalysis] = useState<Analysis>()
  const [graph, setGraph] = useState<Graph>()
  const [error, setError] = useState<ApiError>()
  const [round, setRound] = useState(0)

  useEffect(() => {
    let stopped = false
    let timer: number | undefined
    const params = { path: { analysis_id: analysisId } }

    async function load() {
      try {
        const next = await unwrap(
          api.GET('/api/analyses/{analysis_id}', { params }),
        )
        if (stopped) return
        setAnalysis(next)
        if (next.status === 'queued' || next.status === 'running') {
          timer = window.setTimeout(() => void load(), POLL_MS)
        } else if (next.status === 'done') {
          // 생성된 응답 타입은 span을 number[]로 넓혀 준다.
          const loaded = (await unwrap(
            api.GET('/api/analyses/{analysis_id}/graph', { params }),
          )) as Graph
          if (!stopped) setGraph(loaded)
        }
      } catch (reason) {
        if (!stopped) setError(toApiError(reason))
      }
    }
    void load()
    return () => {
      stopped = true
      window.clearTimeout(timer)
    }
  }, [analysisId, round])

  function reload() {
    setError(undefined)
    setRound((n) => n + 1)
  }

  async function analyzeAgain({ owner, name }: Analysis) {
    setError(undefined)
    try {
      const next = await unwrap(
        api.POST('/api/analyses', { body: { repo_url: `${owner}/${name}` } }),
      )
      if (next.id === analysisId) reload()
      else navigate(`/map/${next.id}`)
    } catch (reason) {
      setError(toApiError(reason))
    }
  }

  const title = analysis && (
    <h1 className="truncate font-mono font-semibold">
      {analysis.owner}/{analysis.name}
      <span className="text-soft ml-2 font-normal">
        {analysis.commit_sha.slice(0, 7)}
      </span>
    </h1>
  )

  if (graph) {
    return (
      <div className="flex h-full flex-col">
        <Header>{title}</Header>
        <Workspace analysisId={analysisId} graph={graph} />
      </div>
    )
  }

  return (
    <div className="flex h-full flex-col">
      <Header>{title}</Header>
      <main className="mx-auto w-full max-w-xl px-6 py-20">
        {error ? (
          <ErrorNote error={error} onRetry={reload} />
        ) : analysis?.status === 'failed' ? (
          <>
            <h2 className="mb-3 text-xl font-bold">분석하지 못했습니다</h2>
            <p>{analysis.error_message}</p>
            <button
              type="button"
              className="button-main mt-5"
              onClick={() => void analyzeAgain(analysis)}
            >
              다시 분석하기
            </button>
          </>
        ) : (
          <div role="status">
            <h2 className="text-xl font-bold">
              {analysis?.status === 'done'
                ? '지도를 그리는 중입니다'
                : analysis?.status === 'queued'
                  ? '차례를 기다리는 중입니다'
                  : '코드를 읽는 중입니다'}
            </h2>
            <p className="text-soft mt-2">
              {analysis?.queue_position
                ? `앞에 ${analysis.queue_position}개가 있습니다.`
                : '보통 몇 초면 끝납니다. 코드는 읽기만 하고 실행하지 않습니다.'}
            </p>
            <div className="bg-raised mt-6 h-1 overflow-hidden rounded-full">
              <div className="bg-lamp h-full w-1/3 animate-pulse rounded-full" />
            </div>
          </div>
        )}
      </main>
    </div>
  )
}
