// @vitest-environment node
/// <reference types="node" />
import { readdirSync, readFileSync } from 'node:fs'
import { beforeAll, describe, expect, it } from 'vitest'
import { compare, diffDefinitions, type FileEdit } from './edits'
import { createExtractor, type Extract } from './extract'
import { fileLevels, impact } from './impact'
import { Index, linkFile } from './link'
import type { Edge, Graph } from './types'

// 공용 픽스처(shared/fixtures)를 브라우저 쪽에서 확인한다. 서버 쪽은 backend/tests/test_analysis.py.

type Fixture = {
  files: Record<string, string>
  nodes: Record<string, string>
  edges: string[]
  impacts: { changed: string[]; levels: Record<string, number> }[]
}

const SHARED = '../shared'
const read = (path: string) => readFileSync(path, 'utf8')
const stdlib = new Set<string>(
  JSON.parse(read(`${SHARED}/python-stdlib.json`)) as string[],
)
const fixtures = readdirSync(`${SHARED}/fixtures`)
  .filter((name) => name.endsWith('.json'))
  .map((name): [string, Fixture] => [
    name,
    JSON.parse(read(`${SHARED}/fixtures/${name}`)) as Fixture,
  ])

let extract: Extract

beforeAll(async () => {
  extract = await createExtractor({
    runtime: 'node_modules/web-tree-sitter/web-tree-sitter.wasm',
    language: readFileSync(
      'node_modules/tree-sitter-python/tree-sitter-python.wasm',
    ),
    query: read(`${SHARED}/queries/python/extract.scm`),
  })
})

function facts(source: string) {
  const result = extract(source)
  if (!result) throw new Error('문법 오류')
  return result
}

function parseEdge(text: string): Edge {
  const [, from, kind, mark, to] = /^(.+) -(\w+)(\??)-> (.+)$/.exec(text)!
  return {
    from: from!,
    to: to!,
    kind: kind as Edge['kind'],
    confidence: mark ? 'inferred' : 'exact',
  }
}

/** 픽스처의 정답을 서버가 준 그래프처럼 만든다. */
function graphOf(fixture: Fixture): Graph {
  const node = (id: string, kind: string) => ({
    id,
    kind: kind as Graph['nodes'][number]['kind'],
    layer: 'other' as const,
    role: null,
    file: kind === 'external' ? null : id.split('::')[0]!,
    span: [1, 1] as [number, number],
    body_hash: '',
    metrics: { lines: 1, members: 0 },
  })
  const edges = fixture.edges.map(parseEdge)
  const externals = new Set(
    edges.map((e) => e.to).filter((id) => id.startsWith('external::')),
  )
  const reexports: Record<string, Record<string, string>> = {
    'src/pkg/__init__.py': {
      Shape: 'src/pkg/shapes.py::Shape',
      Square: 'src/pkg/shapes.py::Square',
    },
    'backend/app/services/__init__.py': {
      FeedService: 'backend/app/services/feed_service.py::FeedService',
    },
  }
  return {
    nodes: [
      ...Object.keys(fixture.files).map((path) => node(path, 'module')),
      ...Object.entries(fixture.nodes).map(([id, kind]) => node(id, kind)),
      ...[...externals].map((id) => node(id, 'external')),
    ],
    edges,
    module_index: { files: Object.keys(fixture.files), reexports },
    failed_files: [],
  }
}

const show = (edge: Edge) =>
  `${edge.from} -${edge.kind}${edge.confidence === 'inferred' ? '?' : ''}-> ${edge.to}`

describe.each(fixtures)('공용 픽스처 %s', (_, fixture) => {
  it('파일을 하나씩 다시 분석해도 서버와 같은 노드와 연결이 나온다', () => {
    const graph = graphOf(fixture)
    for (const [path, source] of Object.entries(fixture.files)) {
      const index = new Index(graph, stdlib)
      const found = facts(source)
      index.replace(path, found)
      const inFile = (id: string) => id.split('::')[0] === path
      expect(
        Object.fromEntries(
          found.definitions.map((d) => [`${path}::${d.name}`, d.kind]),
        ),
      ).toEqual(
        Object.fromEntries(
          Object.entries(fixture.nodes).filter(([id]) => inFile(id)),
        ),
      )
      expect(linkFile(path, found, index).map(show).sort()).toEqual(
        fixture.edges.filter((e) => inFile(parseEdge(e).from)).sort(),
      )
    }
  })

  it('영향 범위가 서버와 같다', () => {
    const graph = graphOf(fixture)
    for (const { changed, levels } of fixture.impacts) {
      expect(Object.fromEntries(impact(graph, changed))).toEqual(levels)
    }
  })
})

describe('편집본 비교', () => {
  const fixture = fixtures.find(([name]) => name === 'fastapi-app.json')![1]
  const SERVICE = 'backend/app/services/feed_service.py'
  const REPO = 'backend/app/repositories/base.py'

  function edit(changes: Record<string, (source: string) => string>) {
    const edits = new Map<string, FileEdit>()
    for (const [path, change] of Object.entries(changes)) {
      const source = fixture.files[path]!
      edits.set(path, { before: facts(source), after: facts(change(source)) })
    }
    return compare(graphOf(fixture), edits, stdlib)
  }

  it('함수 이름을 바꾸면 부르는 곳이 끊어지고 영향받는 곳이 나온다', () => {
    const result = edit({
      [REPO]: (source) => source.replace('def find', 'def search'),
    })
    expect(result.changes).toEqual([
      {
        kind: 'renamed',
        id: `${REPO}::BaseRepository.search`,
        from: `${REPO}::BaseRepository.find`,
      },
    ])
    expect(result.broken.map((e) => e.from)).toEqual([
      `${SERVICE}::FeedService.recommend`,
    ])
    expect([...fileLevels(result.levels).keys()].sort()).toEqual([
      REPO,
      'backend/app/routers/feed.py',
      SERVICE,
    ])
    expect(result.before.affected_files).toBe(2)
    expect(result.after.affected_files).toBe(0)
  })

  it('부르는 쪽까지 고치면 다시 이어진다', () => {
    const result = edit({
      [REPO]: (source) => source.replace('def find', 'def search'),
      [SERVICE]: (source) => source.replace('repo.find', 'repo.search'),
    })
    expect(result.broken).toEqual([])
    expect(result.graph.edges.map(show)).toContain(
      `${SERVICE}::FeedService.recommend -call?-> ${REPO}::BaseRepository.search`,
    )
  })

  it('같은 파일 안에서 옛 이름을 쓰는 곳도 끊어진 연결로 알린다', () => {
    const renamed = (source: string) => source.replace('def rank', 'def order')
    const result = edit({ [SERVICE]: renamed })
    expect(result.broken.map((e) => e.from)).toEqual([
      `${SERVICE}::FeedService.recommend`,
    ])
    const fixed = edit({
      [SERVICE]: (source) => renamed(source).replace('rank(', 'order('),
    })
    expect(fixed.broken).toEqual([])
  })

  it('메서드 본문만 고치면 클래스 전체가 아니라 그 메서드만 바뀐다', () => {
    const result = edit({
      [SERVICE]: (source) => source.replace('items[:10]', 'items[:20]'),
    })
    expect(result.changes).toEqual([
      { kind: 'changed', id: `${SERVICE}::FeedService._pick` },
    ])
    expect(result.levels.has(`${SERVICE}::rank`)).toBe(false)
  })

  it('import나 주석, 빈 줄만 바꾸면 영향이 없다', () => {
    const result = edit({
      [SERVICE]: (source) =>
        `import os\n# 메모\n\n${source.replace('    return sorted', '\n    # 정렬\n    return sorted')}`,
    })
    expect(result.changes).toEqual([])
    expect(result.levels.size).toBe(0)
  })

  it('새 함수가 기존 함수를 부르면 연결이 생긴다', () => {
    const result = edit({
      [SERVICE]: (source) => `${source}\n\ndef top():\n    return rank([])\n`,
    })
    expect(result.changes).toEqual([{ kind: 'added', id: `${SERVICE}::top` }])
    expect(result.graph.edges.map(show)).toContain(
      `${SERVICE}::top -call-> ${SERVICE}::rank`,
    )
    expect(result.after.definitions - result.before.definitions).toBe(1)
  })

  it('클래스 이름을 바꾸면 메서드도 함께 따라간다', () => {
    const before = facts('class A:\n    def f(self):\n        return 1\n')
    const after = facts('class B:\n    def f(self):\n        return 1\n')
    expect(
      diffDefinitions('m.py', before.definitions, after.definitions),
    ).toEqual([
      { kind: 'renamed', id: 'm.py::B', from: 'm.py::A' },
      { kind: 'renamed', id: 'm.py::B.f', from: 'm.py::A.f' },
    ])
  })

  it('이름과 본문이 모두 다르면 삭제와 추가로 본다', () => {
    const before = facts('def a():\n    return 1\n')
    const after = facts('def b(x, y):\n    print(x)\n    return y * 2\n')
    expect(
      diffDefinitions('m.py', before.definitions, after.definitions).map(
        (c) => c.kind,
      ),
    ).toEqual(['added', 'removed'])
  })

  it('문법 오류가 있으면 null을 돌려준다', () => {
    expect(extract('def (:\n')).toBeNull()
  })
})
