import { useCallback, useEffect, useState, type FormEvent } from 'react'
import {
  api,
  toApiError,
  unwrap,
  type Analysis,
  type ApiError,
} from '../../api/client'
import { linkTo, navigate } from '../../router'
import { ErrorNote } from '../../ui/ErrorNote'
import { Header } from '../../ui/Header'

const EXAMPLES = [
  'fastapi/full-stack-fastapi-template',
  'nsidnev/fastapi-realworld-example-app',
  'Kludex/starlette',
]

const STATUS: Record<Analysis['status'], string> = {
  queued: '대기 중',
  running: '분석 중',
  done: '',
  failed: '분석 실패',
}

export function Home() {
  const [url, setUrl] = useState('')
  const [sending, setSending] = useState(false)
  const [error, setError] = useState<ApiError>()
  const [recent, setRecent] = useState<Analysis[]>()
  const [recentError, setRecentError] = useState<ApiError>()

  const loadRecent = useCallback(() => {
    unwrap(api.GET('/api/analyses')).then(
      (list) => {
        setRecent(list)
        setRecentError(undefined)
      },
      (reason: unknown) => setRecentError(toApiError(reason)),
    )
  }, [])
  useEffect(loadRecent, [loadRecent])

  async function start(repoUrl: string) {
    setSending(true)
    setError(undefined)
    try {
      const analysis = await unwrap(
        api.POST('/api/analyses', { body: { repo_url: repoUrl } }),
      )
      navigate(`/map/${analysis.id}`)
    } catch (reason) {
      setError(toApiError(reason))
      setSending(false)
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault()
    void start(url)
  }

  return (
    <div className="flex min-h-full flex-col">
      <Header />
      <main className="mx-auto w-full max-w-3xl px-6 py-16">
        <h1 className="text-3xl leading-snug font-bold">
          이 코드를 바꾸면
          <br />
          어디에 불이 켜질까요?
        </h1>
        <p className="text-soft mt-3 text-base">
          공개 GitHub 저장소의 Python 코드를 층이 있는 지도로 보여줍니다. 함수를
          고르면 영향받는 곳에 불이 켜집니다.
        </p>

        <form onSubmit={submit} className="mt-8">
          <label htmlFor="repo" className="mb-2 block font-medium">
            GitHub 저장소 주소
          </label>
          <div className="flex gap-2">
            <input
              id="repo"
              value={url}
              onChange={(event) => setUrl(event.target.value)}
              placeholder="https://github.com/소유자/저장소"
              maxLength={300}
              autoFocus
              autoComplete="off"
              spellCheck={false}
              className="field h-11 min-w-0 flex-1 font-mono text-base"
            />
            <button
              className="button-main h-11"
              disabled={sending || !url.trim()}
            >
              {sending ? '확인하는 중…' : '지도 만들기'}
            </button>
          </div>
        </form>
        {error && (
          <div className="mt-3">
            <ErrorNote error={error} />
          </div>
        )}

        <section className="mt-12">
          <h2 className="text-lg font-bold">
            {recent?.length ? '최근에 본 지도' : '이런 저장소로 시작해 보세요'}
          </h2>
          {recentError && (
            <div className="mt-3">
              <ErrorNote error={recentError} onRetry={loadRecent} />
            </div>
          )}
          <ul className="divide-line border-line mt-3 divide-y border-y">
            {recent?.map((item) => (
              <li key={item.id}>
                <a
                  {...linkTo(`/map/${item.id}`)}
                  className="hover:bg-panel flex items-baseline gap-3 px-2 py-3"
                >
                  <span className="min-w-0 flex-1 font-mono">
                    {item.owner}/{item.name}
                  </span>
                  <span className="text-soft">
                    {STATUS[item.status] || `파일 ${item.file_count}개`}
                  </span>
                  <span className="text-soft font-mono text-xs">
                    {item.commit_sha.slice(0, 7)}
                  </span>
                </a>
              </li>
            ))}
            {recent?.length === 0 &&
              EXAMPLES.map((name) => (
                <li key={name}>
                  <button
                    type="button"
                    disabled={sending}
                    onClick={() => void start(name)}
                    className="hover:bg-panel w-full px-2 py-3 text-left font-mono"
                  >
                    {name}
                  </button>
                </li>
              ))}
          </ul>
        </section>
      </main>
    </div>
  )
}
