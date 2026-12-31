import type { components } from '../api/generated/schema'

export type Graph = components['schemas']['GraphResponse']
export type GraphNode = components['schemas']['NodeResponse']
export type Edge = components['schemas']['EdgeResponse']
export type EdgeKind = Edge['kind']
export type Confidence = Edge['confidence']
export type Layer = GraphNode['layer']

// 아래는 backend/app/domain/analysis/facts.py와 같은 모양이다.
export type Definition = {
  name: string
  kind: 'class' | 'function' | 'method'
  start: number
  end: number
  bases: string[]
  decorators: string[]
  /** 안쪽 정의를 뺀 자기 코드. 원본과 편집본을 비교할 때 쓴다. */
  text: string
}

export type Import = {
  module: string
  name: string | null
  alias: string | null
}

export type Variable = {
  scope: string
  name: string
  type: string | null
  alias: string | null
}

export type FileFacts = {
  definitions: Definition[]
  imports: Import[]
  calls: { scope: string; callee: string }[]
  variables: Variable[]
  /** 정의와 import를 뺀 모듈 수준 코드 */
  text: string
}

export const EXTERNAL = 'external::'

export function fileOf(id: string): string | null {
  return id.startsWith(EXTERNAL) ? null : (id.split('::', 1)[0] ?? id)
}

/** 파일이나 클래스 안에서의 이름. 파일이면 파일 이름만. */
export function nameOf(id: string): string {
  const [path = id, name] = id.split('::')
  return name ?? path.slice(path.lastIndexOf('/') + 1)
}
