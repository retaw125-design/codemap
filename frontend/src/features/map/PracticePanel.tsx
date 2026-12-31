import { useEffect, useState } from 'react'
import { nameOf } from '../../analysis/types'
import {
  api,
  toApiError,
  unwrap,
  type ApiError,
  type AttemptResult,
  type Question,
  type QuestionType,
} from '../../api/client'
import { ErrorNote } from '../../ui/ErrorNote'
import { percent, TYPE_NAMES } from '../../ui/labels'

type Props = {
  analysisId: number
  question: Question | null
  picked: Set<string>
  result: AttemptResult | null
  onQuestion: (question: Question) => void
  onResult: (result: AttemptResult) => void
  onToggle: (path: string) => void
  onOpen: (id: string) => void
}

export function PracticePanel(props: Props) {
  const { analysisId, question, picked, result } = props
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState<'asking' | 'grading'>()
  const [error, setError] = useState<ApiError>()
  const [aiEnabled, setAiEnabled] = useState(false)

  useEffect(() => {
    unwrap(api.GET('/api/config')).then(
      (config) => setAiEnabled(config.ai_enabled),
      () => setAiEnabled(false),
    )
  }, [])

  async function ask(type: QuestionType) {
    setBusy('asking')
    setError(undefined)
    try {
      const next = await unwrap(
        api.POST('/api/analyses/{analysis_id}/questions', {
          params: { path: { analysis_id: analysisId } },
          body: { type },
        }),
      )
      setReason('')
      props.onQuestion(next)
    } catch (reason) {
      setError(toApiError(reason))
    } finally {
      setBusy(undefined)
    }
  }

  async function submit(id: number) {
    setBusy('grading')
    setError(undefined)
    try {
      props.onResult(
        await unwrap(
          api.POST('/api/questions/{question_id}/attempts', {
            params: { path: { question_id: id } },
            body: { selected_files: [...picked], reason },
          }),
        ),
      )
    } catch (reason) {
      setError(toApiError(reason))
    } finally {
      setBusy(undefined)
    }
  }

  const askButtons = (
    <div className="flex flex-wrap gap-2">
      <button
        type="button"
        className={question && !result ? 'button' : 'button-main'}
        disabled={!!busy}
        onClick={() => void ask('impact')}
      >
        {TYPE_NAMES.impact} 문제
      </button>
      {aiEnabled && (
        <button
          type="button"
          className="button"
          disabled={!!busy}
          onClick={() => void ask('feature_location')}
        >
          {TYPE_NAMES.feature_location} 문제
        </button>
      )}
    </div>
  )

  return (
    <div className="space-y-4">
      {error && <ErrorNote error={error} />}
      {busy === 'asking' && (
        <p role="status" className="text-soft">
          문제를 준비하는 중입니다…
        </p>
      )}
      {!question && (
        <>
          <p>코드를 바꾸면 어디까지 영향이 갈지 지도에서 직접 골라 보세요.</p>
          {askButtons}
          {!aiEnabled && (
            <p className="text-soft text-xs">
              backend/.env에 OPENAI_API_KEY를 넣으면 기능 추가 위치 문제와 이유
              채점도 쓸 수 있습니다.
            </p>
          )}
        </>
      )}

      {question && !result && (
        <form
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault()
            void submit(question.id)
          }}
        >
          <p className="text-base leading-relaxed font-medium">
            {question.prompt}
          </p>
          <div>
            <h3 className="mb-1 font-medium">
              고른 파일{' '}
              <span className="text-soft tabular-nums">{picked.size}</span>
            </h3>
            {picked.size === 0 ? (
              <p className="text-soft">
                지도에서 폴더를 펼쳐 건물을 누르거나 왼쪽 목록에서 체크하세요.
              </p>
            ) : (
              <ul>
                {[...picked].map((path) => (
                  <li key={path} className="flex items-center gap-2">
                    <span
                      className="min-w-0 flex-1 truncate font-mono text-xs"
                      title={path}
                    >
                      {path}
                    </span>
                    <button
                      type="button"
                      aria-label={`${path} 빼기`}
                      className="text-soft hover:text-ink px-2 py-1"
                      onClick={() => props.onToggle(path)}
                    >
                      빼기
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <label className="block">
            <span className="mb-1 block font-medium">
              그렇게 생각한 이유{' '}
              <span className="text-soft font-normal">(선택)</span>
            </span>
            <textarea
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              rows={3}
              maxLength={2000}
              className="field block w-full resize-y py-2"
            />
            {aiEnabled && (
              <span className="text-soft mt-1 block text-xs">
                이유를 쓰면 채점을 위해 OpenAI로 전송됩니다.
              </span>
            )}
          </label>
          <button
            className="button-main w-full"
            disabled={!!busy || picked.size === 0}
          >
            {busy === 'grading' ? '채점하는 중…' : '채점하기'}
          </button>
          <details>
            <summary className="text-soft">다른 문제 받기</summary>
            <div className="mt-2">{askButtons}</div>
          </details>
        </form>
      )}

      {question && result && (
        <>
          <p className="text-soft">{question.prompt}</p>
          <p className="flex items-baseline gap-6" role="status">
            <span>
              위치{' '}
              <strong className="text-lamp text-3xl tabular-nums">
                {percent(result.location_score)}
              </strong>
            </span>
            {result.reason_score !== null && (
              <span>
                이유{' '}
                <strong className="text-3xl tabular-nums">
                  {percent(result.reason_score)}
                </strong>
              </span>
            )}
          </p>
          <Answers
            answers={result.answer_files}
            picked={picked}
            onOpen={props.onOpen}
          />
          {result.rationale && <p>{result.rationale}</p>}
          {result.feedback && (
            <p className="bg-raised rounded-md px-3 py-2">{result.feedback}</p>
          )}
          {question.target_node_id && (
            <p className="text-soft">
              정답은 import와 호출을 따라가 계산했습니다. 지도에 켜진 불빛이 그
              길입니다.
            </p>
          )}
          {askButtons}
        </>
      )}
    </div>
  )
}

type AnswersProps = {
  answers: string[]
  picked: Set<string>
  onOpen: (path: string) => void
}

function Answers({ answers, picked, onOpen }: AnswersProps) {
  const rows = [
    ...answers.map((path) => ({
      path,
      note: picked.has(path) ? '맞힘' : '놓침',
      color: picked.has(path) ? 'text-added' : 'text-removed',
    })),
    ...[...picked]
      .filter((path) => !answers.includes(path))
      .map((path) => ({ path, note: '영향 없음', color: 'text-soft' })),
  ]
  return (
    <ul>
      {rows.map(({ path, note, color }) => (
        <li key={path}>
          <button
            type="button"
            title={path}
            onClick={() => onOpen(path)}
            className="hover:bg-raised flex w-full items-baseline gap-2 rounded px-1.5 py-1 text-left"
          >
            <span className={`w-14 shrink-0 text-xs ${color}`}>{note}</span>
            <span className="shrink-0 font-mono text-xs">{nameOf(path)}</span>
            <span className="text-soft min-w-0 truncate font-mono text-xs">
              {path.slice(0, path.lastIndexOf('/'))}
            </span>
          </button>
        </li>
      ))}
    </ul>
  )
}
