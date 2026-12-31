// @vitest-environment node
import { expect, it } from 'vitest'
import type { Graph, GraphNode } from '../analysis/types'
import { arrange, DEPTH, groupFolders, layoutMap, refit } from './layout'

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

const layers = ['api', 'service', 'repository', 'model', 'other'] as const

function city(files: number): Graph {
  const nodes: GraphNode[] = []
  for (let i = 0; i < files; i++) {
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
  return {
    nodes,
    edges: [],
    module_index: { files: [], reexports: {} },
    failed_files: [],
  }
}

it('파일이 아무리 많아도 전체 보기의 글자가 읽을 수 있는 크기로 남는다', () => {
  const { width, height, buildings, homes } = layoutMap(city(2000), null, 3)
  // 1440×900 창에서 지도에 남는 자리. 폴더 이름은 14.5 크기로 그린다.
  const zoom = Math.min((768 - 24) / width, (850 - 112) / height)
  expect(14.5 * zoom).toBeGreaterThan(11)
  expect(buildings.size).toBe(0)
  expect(homes.size).toBe(2020)
})

it('폴더 하나를 펼쳐도 건물과 카드가 서로 겹치지 않는다', () => {
  const graph = city(300)
  const closed = layoutMap(graph, null, 3)
  for (const { id, files } of closed.folders) {
    const { folders, buildings } = layoutMap(graph, id, 3)
    expect([...buildings.keys()].sort()).toEqual([...files].sort())
    const all = [...buildings.values(), ...folders.filter((f) => !f.open)]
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
    const area = folders.find((f) => f.open)!
    for (const b of buildings.values()) {
      expect(b.x).toBeGreaterThanOrEqual(area.x)
      expect(b.x + b.width + DEPTH).toBeLessThanOrEqual(area.x + area.width)
      expect(b.y + b.height).toBeLessThanOrEqual(area.y + area.height)
    }
  }
})

it('파일이 적은 저장소는 처음부터 펼쳐 보여준다', () => {
  const { buildings, foldable } = layoutMap(city(8), null, 3)
  expect(foldable).toBe(false)
  expect(buildings.size).toBe(8)
})

it('폴더가 많으면 깊고 작은 폴더부터 상위 폴더에 합친다', () => {
  const files = [
    'main.py',
    ...['a', 'b', 'c', 'd', 'e'].map((name) => `app/${name}/x.py`),
    'app/e/deep/one.py',
    'app/e/deep/two.py',
  ]
  const groups = groupFolders(files)
  expect(groups.size).toBe(6)
  expect(groups.get('app/e')).toEqual([
    'app/e/x.py',
    'app/e/deep/one.py',
    'app/e/deep/two.py',
  ])
  expect([...groups.values()].flat().sort()).toEqual([...files].sort())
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
