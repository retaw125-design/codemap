import type { Layer } from '../analysis/types'
import type { QuestionType } from '../api/client'

export const TYPE_NAMES: Record<QuestionType, string> = {
  impact: '영향 범위',
  feature_location: '기능 추가 위치',
}

export type Floor = Layer | 'external'

/** 위층부터 아래층 순서 */
export const FLOORS: { id: Floor; name: string; hint: string }[] = [
  { id: 'api', name: 'API', hint: '요청이 들어오는 곳' },
  { id: 'service', name: '서비스', hint: '일을 처리하는 곳' },
  { id: 'repository', name: '저장소', hint: 'DB와 만나는 곳' },
  { id: 'model', name: '모델', hint: '데이터의 모양' },
  { id: 'other', name: '그 외', hint: '설정, 도구, 테스트' },
  { id: 'external', name: '라이브러리', hint: '가져다 쓰는 것' },
]

export function percent(score: number) {
  return `${Math.round(score * 100)}점`
}
