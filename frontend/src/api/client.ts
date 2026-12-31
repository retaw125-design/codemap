import createClient from 'openapi-fetch'
import type { components, paths } from './generated/schema'

type Schemas = components['schemas']
export type ErrorResponse = Schemas['ErrorResponse']
export type Analysis = Schemas['AnalysisResponse']
export type Question = Schemas['QuestionResponse']
export type QuestionType = Question['type']
export type AttemptResult = Schemas['AttemptResponse']
export type AttemptRecord = Schemas['AttemptRecordResponse']

/** 사용자에게 그대로 보여줄 수 있는 에러 */
export class ApiError extends Error {
  readonly code: string
  readonly requestId?: string

  constructor(code: string, message: string, requestId?: string) {
    super(message)
    this.code = code
    this.requestId = requestId
  }
}

export const api = createClient<paths>({
  // 빌드한 화면은 백엔드가 같은 주소에서 보여준다. 개발 중에만 주소가 다르다.
  baseUrl:
    import.meta.env.VITE_API_BASE_URL ||
    (import.meta.env.DEV ? 'http://localhost:8000' : window.location.origin),
  // 테스트에서 fetch를 바꿔 끼울 수 있게 부를 때마다 찾는다.
  fetch: (request) => globalThis.fetch(request),
})

function isErrorResponse(value: unknown): value is ErrorResponse {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as ErrorResponse).message === 'string' &&
    typeof (value as ErrorResponse).request_id === 'string'
  )
}

/** 성공이면 본문을, 아니면 ApiError를 던진다. */
export async function unwrap<T>(
  call: Promise<{ data?: T; error?: unknown }>,
): Promise<T> {
  let result
  try {
    result = await call
  } catch {
    throw new ApiError(
      'CONNECTION_FAILED',
      'CodeMap 서버에 연결할 수 없습니다. 실행 창이 켜져 있는지 확인해 주세요.',
    )
  }
  if (result.data !== undefined) return result.data
  if (isErrorResponse(result.error)) {
    const { code, message, request_id } = result.error
    throw new ApiError(code, message, request_id)
  }
  throw new ApiError(
    'UNEXPECTED_RESPONSE',
    '서버가 예상하지 못한 응답을 보냈습니다. 잠시 후 다시 시도해 주세요.',
  )
}

export function toApiError(error: unknown): ApiError {
  return error instanceof ApiError
    ? error
    : new ApiError(
        'UNEXPECTED',
        '화면에서 문제가 생겼습니다. 새로고침해 주세요.',
      )
}
