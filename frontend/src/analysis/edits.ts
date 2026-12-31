import { impact, fileLevels, type Levels } from './impact'
import { Index, linkFile } from './link'
import {
  fileOf,
  type Definition,
  type Edge,
  type FileFacts,
  type Graph,
  type GraphNode,
} from './types'

export type FileEdit = { before: FileFacts; after: FileFacts }

export type Change = {
  kind: 'changed' | 'added' | 'removed' | 'renamed'
  /** 편집본의 ID. 삭제면 원본의 ID */
  id: string
  /** 이름을 바꾸기 전 ID */
  from?: string
}

export type Comparison = {
  graph: Graph
  changes: Change[]
  /** 이름이 사라져 더는 닿지 않는 연결 (다른 파일 → 없어진 노드) */
  broken: Edge[]
  /** 원본 기준으로 이 편집이 닿는 곳 */
  levels: Levels
  before: Stats
  after: Stats
}

export type Stats = {
  definitions: number
  edges: number
  affected_files: number
}

/** 이름 변경으로 볼 본문 유사도의 최저값 */
const SIMILAR = 0.6

export function compare(
  base: Graph,
  edits: Map<string, FileEdit>,
  stdlib: Set<string>,
): Comparison {
  const changes: Change[] = []
  const modules: string[] = []
  for (const [path, { before, after }] of edits) {
    changes.push(
      ...diffDefinitions(path, before.definitions, after.definitions),
    )
    if (before.text !== after.text) modules.push(path)
  }

  const index = new Index(base, stdlib)
  for (const [path, { after }] of edits) index.replace(path, after)

  const nodes = base.nodes.filter(
    (node) => !node.id.includes('::') || !edits.has(fileOf(node.id) ?? ''),
  )
  const originals = new Map(base.nodes.map((node) => [node.id, node]))
  for (const [path, { after }] of edits) {
    nodes.push(...editedNodes(path, after.definitions, originals, changes))
  }
  const alive = new Set(nodes.map((node) => node.id))

  const broken: Edge[] = []
  const newIds = new Map(changes.map((change) => [change.from, change.id]))
  const edges = base.edges.filter((edge) => {
    const edit = edits.get(fileOf(edge.from) ?? '')
    if (edit) {
      const from = newIds.get(edge.from) ?? edge.from
      if (!alive.has(edge.to) && stillMentions(edit.after, from, edge.to)) {
        broken.push({ ...edge, from })
      }
      return false
    }
    if (alive.has(edge.to)) return true
    broken.push(edge)
    return false
  })
  for (const [path, { after }] of edits) {
    edges.push(...linkFile(path, after, index))
  }
  for (const edge of edges) {
    // 편집하면서 새로 쓴 외부 라이브러리
    if (!alive.has(edge.to) && edge.to.startsWith('external::')) {
      alive.add(edge.to)
      nodes.push({ ...blankNode, id: edge.to, kind: 'external' })
    }
  }

  const graph: Graph = { ...base, nodes, edges }
  const starts = changes
    .filter((change) => change.kind !== 'added')
    .map((change) => change.from ?? change.id)
  const levels = impact(base, topmost(starts), modules)
  const editedFiles = changes.filter((c) => c.kind !== 'removed')
  const after = impact(graph, topmost(editedFiles.map((c) => c.id)), modules)
  return {
    graph,
    changes,
    broken,
    levels,
    before: stats(base, levels),
    after: stats(graph, after),
  }
}

/** 고친 파일이 없어진 이름을 아직 쓰고 있는지 */
function stillMentions(facts: FileFacts, from: string, gone: string) {
  const name = lastName(gone.split('::')[1] ?? '')
  const scope = from.split('::')[1] ?? ''
  return (
    facts.calls.some(
      (call) => call.scope === scope && lastName(call.callee) === name,
    ) ||
    (!scope && facts.imports.some((item) => item.name === name)) ||
    facts.definitions.some(
      (d) =>
        d.name === scope && d.bases.some((base) => lastName(base) === name),
    )
  )
}

function stats(graph: Graph, levels: Levels): Stats {
  return {
    definitions: graph.nodes.filter(
      (node) => node.id.includes('::') && node.file,
    ).length,
    edges: graph.edges.length,
    affected_files: [...fileLevels(levels).values()].filter(
      (level) => level > 0,
    ).length,
  }
}

/** 클래스가 이미 있으면 그 안의 메서드는 따로 세지 않아도 된다. */
function topmost(ids: string[]): string[] {
  const all = new Set(ids)
  return ids.filter(
    (id) => ![...all].some((other) => id.startsWith(`${other}.`)),
  )
}

const blankNode: GraphNode = {
  id: '',
  kind: 'function',
  layer: 'other',
  role: null,
  file: null,
  span: [0, 0],
  body_hash: '',
  metrics: { lines: 0, members: 0 },
}

function editedNodes(
  path: string,
  definitions: Definition[],
  originals: Map<string, GraphNode>,
  changes: Change[],
): GraphNode[] {
  const oldIds = new Map(changes.map((change) => [change.id, change.from]))
  const layer = originals.get(path)?.layer ?? 'other'
  return definitions.map((definition) => {
    const id = `${path}::${definition.name}`
    const original = originals.get(oldIds.get(id) ?? id)
    return {
      ...blankNode,
      id,
      kind: definition.kind,
      layer,
      role: original?.role ?? null,
      file: path,
      span: [definition.start, definition.end],
      metrics: {
        lines: definition.end - definition.start + 1,
        members: definitions.filter(
          (d) => parentName(d.name) === definition.name,
        ).length,
      },
    }
  })
}

function parentName(name: string) {
  return name.slice(0, Math.max(name.lastIndexOf('.'), 0))
}

export function diffDefinitions(
  path: string,
  before: Definition[],
  after: Definition[],
): Change[] {
  const id = (name: string) => `${path}::${name}`
  const changes: Change[] = []
  const oldByName = new Map(before.map((d) => [d.name, d]))
  const newNames = new Set(after.map((d) => d.name))
  const removed = new Map(
    before.filter((d) => !newNames.has(d.name)).map((d) => [d.name, d]),
  )
  /** 이름이 바뀐 클래스: 새 이름 → 옛 이름. 메서드 짝을 찾을 때 쓴다. */
  const renamed = new Map<string, string>()

  // 정의는 줄 순서라 클래스가 항상 자기 메서드보다 먼저 나온다.
  for (const definition of after) {
    const same = oldByName.get(definition.name)
    if (same) {
      if (same.text !== definition.text || same.kind !== definition.kind) {
        changes.push({ kind: 'changed', id: id(definition.name) })
      }
      continue
    }
    const parent = parentName(definition.name)
    const oldParent = renamed.get(parent) ?? parent
    const moved = `${oldParent}.${lastName(definition.name)}`
    let match = oldParent !== parent ? removed.get(moved) : undefined
    let best = SIMILAR
    if (!match) {
      for (const candidate of removed.values()) {
        if (candidate.kind !== definition.kind) continue
        if (parentName(candidate.name) !== oldParent) continue
        const score = similarity(candidate, definition, before, after)
        if (score >= best) {
          best = score
          match = candidate
        }
      }
    }
    if (match) {
      removed.delete(match.name)
      renamed.set(definition.name, match.name)
      changes.push({
        kind: 'renamed',
        id: id(definition.name),
        from: id(match.name),
      })
    } else {
      changes.push({ kind: 'added', id: id(definition.name) })
    }
  }
  for (const name of removed.keys()) {
    changes.push({ kind: 'removed', id: id(name) })
  }
  return changes
}

function lastName(name: string) {
  return name.slice(name.lastIndexOf('.') + 1)
}

/** 이름을 지운 줄들이 얼마나 겹치는지 (0~1). 클래스는 안쪽 이름들도 함께 본다. */
function similarity(
  a: Definition,
  b: Definition,
  before: Definition[],
  after: Definition[],
): number {
  const left = linesOf(a, before)
  const right = linesOf(b, after)
  const rest = [...right]
  let common = 0
  for (const line of left) {
    const found = rest.indexOf(line)
    if (found >= 0) {
      rest.splice(found, 1)
      common++
    }
  }
  return (2 * common) / (left.length + right.length)
}

function linesOf(definition: Definition, all: Definition[]): string[] {
  const own = lastName(definition.name)
  const name = new RegExp(`(?<![\\p{L}\\p{N}_])${own}(?![\\p{L}\\p{N}_])`, 'gu')
  const members = all
    .filter((d) => parentName(d.name) === definition.name)
    .map((d) => `.${lastName(d.name)}`)
  return [
    ...definition.text
      .split('\n')
      .map((line) => line.trim().replace(name, '·')),
    ...members,
  ]
}
