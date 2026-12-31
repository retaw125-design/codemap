import type { Change, Comparison } from '../../analysis/edits'
import { fileOf, nameOf } from '../../analysis/types'
import { NodeLink } from './NodeLink'

const KINDS: Record<Change['kind'], string> = {
  changed: '내용 변경',
  added: '추가',
  removed: '삭제',
  renamed: '이름 변경',
}

type Props = {
  comparison: Comparison | null
  /** 문법 오류로 아직 반영하지 못한 파일 */
  unread: string[]
  edited: string[]
  onSelect: (id: string) => void
  onRevert: (path: string) => void
}

export function ComparePanel(props: Props) {
  const { comparison, unread, edited, onSelect, onRevert } = props
  if (!edited.length) {
    return (
      <div className="text-soft space-y-2">
        <p className="text-ink font-medium">아직 고친 코드가 없습니다.</p>
        <p>
          파일을 열어 함수 이름이나 내용을 바꿔 보세요. 그 변경이 닿는 곳에 불이
          켜지고, 원본과 비교한 결과가 여기에 나옵니다. 실제 저장소는 바뀌지
          않습니다.
        </p>
      </div>
    )
  }

  const rows = comparison
    ? ([
        [
          '영향받는 다른 파일',
          comparison.before.affected_files,
          comparison.after.affected_files,
        ],
        [
          '함수와 클래스',
          comparison.before.definitions,
          comparison.after.definitions,
        ],
        ['연결', comparison.before.edges, comparison.after.edges],
      ] as const)
    : []

  return (
    <div className="space-y-4">
      {unread.map((path) => (
        <p
          key={path}
          role="status"
          className="border-lamp/50 bg-lamp/10 rounded-md border px-3 py-2"
        >
          {nameOf(path)}에 문법 오류가 있습니다. 고칠 때까지 마지막으로 읽은
          상태를 보여줍니다.
        </p>
      ))}
      {comparison && (
        <>
          {comparison.broken.length > 0 && (
            <section className="border-removed/50 bg-removed/10 rounded-md border px-3 py-2">
              <h3 className="font-medium">
                끊어진 연결 {comparison.broken.length}개
              </h3>
              <p className="text-soft text-xs">
                없어진 이름을 아직 쓰고 있는 곳입니다.
              </p>
              <ul className="mt-1">
                {[...new Set(comparison.broken.map((edge) => edge.from))].map(
                  (id) => (
                    <NodeLink key={id} id={id} onSelect={onSelect} />
                  ),
                )}
              </ul>
            </section>
          )}
          <table className="w-full tabular-nums">
            <thead className="text-soft text-xs">
              <tr>
                <th className="pb-1 text-left font-normal">비교</th>
                <th className="pb-1 text-right font-normal">원본</th>
                <th className="pb-1 text-right font-normal">편집본</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(([name, before, after]) => (
                <tr key={name} className="border-line border-t">
                  <th className="py-1.5 text-left font-normal">{name}</th>
                  <td className="text-right">{before}</td>
                  <td
                    className={`text-right ${before === after ? '' : 'font-bold'}`}
                  >
                    {after}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <section>
            <h3 className="mb-1 font-medium">바뀐 코드</h3>
            {comparison.changes.length === 0 ? (
              <p className="text-soft">함수나 클래스에는 바뀐 것이 없습니다.</p>
            ) : (
              <ul>
                {comparison.changes.map((change) => (
                  <li
                    key={`${change.kind}${change.id}`}
                    className="flex gap-2 py-1"
                  >
                    <span
                      className={`w-16 shrink-0 text-xs leading-5 ${change.kind === 'added' ? 'text-added' : change.kind === 'removed' ? 'text-removed' : 'text-lamp'}`}
                    >
                      {KINDS[change.kind]}
                    </span>
                    <span className="min-w-0 font-mono text-xs leading-5">
                      {change.from && `${nameOf(change.from)} → `}
                      {nameOf(change.id)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
            {comparison.changes.some(({ kind }) => kind === 'removed') &&
              comparison.changes.some(({ kind }) => kind === 'added') && (
                <p className="text-soft mt-1 text-xs">
                  이름과 내용을 한꺼번에 많이 바꾸면 이름 변경이 아니라 삭제와
                  추가로 보입니다.
                </p>
              )}
          </section>
        </>
      )}
      <ul className="space-y-1">
        {edited.map((path) => (
          <li key={path} className="flex items-center gap-2">
            <span
              className="min-w-0 flex-1 truncate font-mono text-xs"
              title={path}
            >
              {fileOf(path)}
            </span>
            <button
              type="button"
              className="button h-8"
              onClick={() => onRevert(path)}
            >
              원본으로 되돌리기
            </button>
          </li>
        ))}
      </ul>
    </div>
  )
}
