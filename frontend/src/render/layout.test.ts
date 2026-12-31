// @vitest-environment node
import ELK from 'elkjs/lib/elk.bundled.js'
import { expect, it } from 'vitest'
import type { Graph, GraphNode } from '../analysis/types'
import { arrange, DEPTH, layoutMap, refit } from './layout'

function node(id: string, extra: Partial<GraphNode> = {}): GraphNode {
  return {
    id,
    kind: 'function',
    layer: 'service',
    role: null,
    file: id.split('::')[0]!,
    span: [1, 2],
    body_hash: '',
    metrics: { lines: 2, members: 0 },
    ...extra,
  }
}

it('건물이 서로 겹치지 않는다', async () => {
  const layers = ['api', 'service', 'repository', 'model', 'other'] as const
  const nodes: GraphNode[] = []
  for (let i = 0; i < 120; i++) {
    const path = `app/${'abcdefghijk'[i % 11]}/file_${i}.py`
    const layer = layers[i % 5]!
    nodes.push(node(path, { kind: 'module', layer }))
    for (let j = 0; j < (i * 7) % 25; j++) {
      nodes.push(node(`${path}::f${j}`, { layer }))
    }
  }
  for (let i = 0; i < 20; i++) {
    nodes.push(node(`external::lib${i}`, { kind: 'external', file: null }))
  }
  const graph: Graph = {
    nodes,
    edges: [],
    module_index: { files: [], reexports: {} },
    failed_files: [],
  }
  const { buildings } = await layoutMap(graph, new ELK())
  expect(buildings.size).toBe(140)

  const all = [...buildings.values()]
  const overlapping = all.flatMap((a, i) =>
    all
      .slice(i + 1)
      .filter(
        (b) =>
          a.x < b.x + b.width &&
          b.x < a.x + a.width &&
          a.y - DEPTH < b.y + b.height &&
          b.y - DEPTH < a.y + a.height,
      )
      .map((b) => `${a.id} ${b.id}`),
  )
  expect(overlapping).toEqual([])
})

it('클래스는 메서드 칸을 품고, 너무 많으면 남은 수를 알려준다', () => {
  const file = 'a.py'
  const small = arrange([
    node(`${file}::A`, { kind: 'class', span: [1, 9] }),
    node(`${file}::A.x`, { kind: 'method', span: [2, 3] }),
    node(`${file}::A.y`, { kind: 'method', span: [4, 5] }),
    node(`${file}::f`, { span: [10, 11] }),
  ])
  expect(small.cells.map((cell) => cell.shape)).toEqual([
    'box',
    'room',
    'room',
    'pill',
  ])
  expect(small.rows).toBe(3)

  const many = Array.from({ length: 40 }, (_, i) =>
    node(`${file}::f${i}`, { span: [i + 1, i + 1] }),
  )
  const { cells, hidden } = arrange(many)
  expect(cells.length + hidden).toBe(40)
  expect(hidden).toBeGreaterThan(0)
})

it('편집으로 함수가 늘어도 창문이 건물 밖으로 나가지 않는다', () => {
  const members = Array.from({ length: 12 }, (_, i) =>
    node(`a.py::f${i}`, { span: [i + 1, i + 1] }),
  )
  const { cells, rows, hidden } = arrange(members)
  const building = refit(
    {
      id: 'a.py',
      floor: 'service',
      x: 0,
      y: 0,
      width: 112,
      height: 40,
      cells: [],
      hidden: 0,
    },
    cells,
    rows,
    hidden,
  )
  for (const cell of building.cells) {
    expect(cell.y + cell.height).toBeLessThanOrEqual(building.height)
  }
})
