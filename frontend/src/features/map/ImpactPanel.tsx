import type { Levels } from '../../analysis/impact'
import { fileLevels } from '../../analysis/impact'
import {
  EXTERNAL,
  fileOf,
  nameOf,
  type Graph,
  type GraphNode,
} from '../../analysis/types'
import { NodeLink } from './NodeLink'

const KINDS: Record<GraphNode['kind'], string> = {
  module: '파일',
  class: '클래스',
  function: '함수',
  method: '메서드',
  external: '라이브러리',
}

const ROLES: Record<string, string> = {
  api_endpoint: 'API 입구',
  db_model: 'DB 테이블',
  schema: '데이터 형식',
}

type Props = {
  graph: Graph
  selected: string | null
  levels: Levels
  onSelect: (id: string) => void
}

export function ImpactPanel({ graph, selected, levels, onSelect }: Props) {
  const node = graph.nodes.find(({ id }) => id === selected)
  if (!node) {
    return (
      <div className="text-soft space-y-2">
        <p className="text-ink font-medium">
          지도에서 폴더를 눌러 펼쳐 보세요.
        </p>
        <p>
          펼친 폴더 안에서 건물은 파일, 창문은 함수와 클래스입니다. 하나를
          고르면 그 코드를 바꿨을 때 영향받는 곳에 불이 켜집니다. 가까운
          곳일수록 밝습니다.
        </p>
        <p>
          접힌 폴더에는 불이 켜진 파일 수가 나옵니다. 오른쪽 코드를 직접 고쳐도
          지도에 반영됩니다.
        </p>
      </div>
    )
  }

  const steps = new Map<number, string[]>()
  for (const [id, level] of levels) {
    if (level > 0) steps.set(level, [...(steps.get(level) ?? []), id])
  }
  const files = [...fileLevels(levels)].filter(([, level]) => level > 0).length
  const uses = new Set(
    graph.edges
      .filter(
        (edge) =>
          edge.from === selected || edge.from.startsWith(`${selected}.`),
      )
      .map((edge) => edge.to)
      .filter((id) => id !== selected && !id.startsWith(`${selected}.`)),
  )

  return (
    <div className="space-y-4">
      <div>
        <h2 className="font-mono text-base font-semibold">
          {node.kind === 'external'
            ? node.id.slice(EXTERNAL.length)
            : nameOf(node.id)}
        </h2>
        <p className="text-soft">
          {(node.role && ROLES[node.role]) ?? KINDS[node.kind]}
          {node.file && `, ${node.file}`}
        </p>
      </div>
      <p className="text-base">
        {files === 0 ? (
          levels.size > 1 ? (
            '같은 파일 안에서만 영향이 있습니다.'
          ) : (
            '이 저장소에서 여기에 기대는 코드를 찾지 못했습니다.'
          )
        ) : (
          <>
            {node.kind === 'external' ? '이것을 쓰는 곳을 따라가면' : '바꾸면'}{' '}
            <strong className="text-lamp">파일 {files}개</strong>가
            영향받습니다.
          </>
        )}
      </p>
      {[...steps.entries()]
        .sort(([a], [b]) => a - b)
        .map(([level, ids]) => (
          <section key={level}>
            <h3 className="mb-1 font-medium">
              {level === 1 ? '바로 영향받는 곳' : `${level}단계 건너`}{' '}
              <span className="text-soft tabular-nums">{ids.length}</span>
            </h3>
            <ul>
              {ids.sort().map((id) => (
                <NodeLink key={id} id={id} onSelect={onSelect} />
              ))}
            </ul>
          </section>
        ))}
      {uses.size > 0 && node.kind !== 'module' && (
        <section>
          <h3 className="mb-1 font-medium">
            이 코드가 쓰는 것{' '}
            <span className="text-soft tabular-nums">{uses.size}</span>
          </h3>
          <ul>
            {[...uses]
              .sort((a, b) => Number(!fileOf(a)) - Number(!fileOf(b)))
              .map((id) => (
                <NodeLink key={id} id={id} onSelect={onSelect} />
              ))}
          </ul>
        </section>
      )}
    </div>
  )
}
