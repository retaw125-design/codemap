import { EXTERNAL, fileOf, nameOf } from '../../analysis/types'

type Props = { id: string; onSelect: (id: string) => void }

export function NodeLink({ id, onSelect }: Props) {
  const file = fileOf(id)
  const isFile = file === id
  return (
    <li>
      <button
        type="button"
        title={id}
        onClick={() => onSelect(id)}
        className="hover:bg-raised flex w-full items-baseline gap-2 rounded px-1.5 py-1 text-left"
      >
        <span className="min-w-0 truncate font-mono text-xs">
          {file ? nameOf(id) : id.slice(EXTERNAL.length)}
        </span>
        <span className="text-soft min-w-0 truncate text-xs">
          {!file ? '라이브러리' : isFile ? file : nameOf(file)}
        </span>
      </button>
    </li>
  )
}
