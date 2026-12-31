import type { ApiError } from '../api/client'

type Props = { error: ApiError; onRetry?: () => void }

export function ErrorNote({ error, onRetry }: Props) {
  return (
    <div
      role="alert"
      className="border-removed/50 bg-removed/10 flex flex-wrap items-center gap-3 rounded-md border px-3 py-2"
    >
      <p className="min-w-0 flex-1">
        {error.message}
        {error.requestId && (
          <span className="text-soft block text-xs">
            요청 번호 {error.requestId}
          </span>
        )}
      </p>
      {onRetry && (
        <button type="button" className="button" onClick={onRetry}>
          다시 시도
        </button>
      )}
    </div>
  )
}
