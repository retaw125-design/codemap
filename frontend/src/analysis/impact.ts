import { fileOf, type Graph } from './types'

export type Levels = Map<string, number>

/**
 * 영향받는 노드 → 단계. 바꾼 노드는 0단계다.
 * backend/app/domain/analysis/impact.py와 같은 규칙이고 shared/fixtures로 확인한다.
 *
 * alone은 안쪽 정의까지 바뀐 것으로 보지 않을 노드다(파일의 모듈 수준 코드만 고쳤을 때).
 */
export function impact(
  graph: Graph,
  changed: Iterable<string>,
  alone: Iterable<string> = [],
): Levels {
  const dependents = new Map<string, string[]>()
  const importers = new Map<string, string[]>()
  for (const edge of graph.edges) {
    const table = edge.kind === 'import' ? importers : dependents
    const list = table.get(edge.to)
    if (list) list.push(edge.from)
    else table.set(edge.to, [edge.from])
  }

  const levels: Levels = new Map()
  for (const start of changed) {
    levels.set(start, 0)
    const prefix = start.includes('::') ? `${start}.` : `${start}::`
    for (const node of graph.nodes) {
      if (node.kind !== 'external' && node.id.startsWith(prefix)) {
        levels.set(node.id, 0)
      }
    }
    if (start.endsWith('.__init__')) {
      levels.set(start.slice(0, -'.__init__'.length), 0)
    }
  }
  for (const start of alone) levels.set(start, 0)

  const queue = [...levels.keys()]
  for (let i = 0; i < queue.length; i++) {
    const current = queue[i]!
    for (const source of dependents.get(current) ?? []) {
      if (!levels.has(source)) {
        levels.set(source, levels.get(current)! + 1)
        queue.push(source)
      }
    }
  }

  const leaves: Levels = new Map()
  for (const [target, level] of levels) {
    for (const source of importers.get(target) ?? []) {
      if (!levels.has(source)) {
        leaves.set(source, Math.min(level + 1, leaves.get(source) ?? Infinity))
      }
    }
  }
  return new Map([...levels, ...leaves])
}

/** 영향받는 파일 → 가장 가까운 단계. 바꾼 노드가 있는 파일은 0이다. */
export function fileLevels(levels: Levels): Map<string, number> {
  const files = new Map<string, number>()
  for (const [id, level] of levels) {
    const file = fileOf(id)
    if (file) files.set(file, Math.min(level, files.get(file) ?? Infinity))
  }
  return files
}
