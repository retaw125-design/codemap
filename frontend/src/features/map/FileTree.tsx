import { useMemo, useState } from 'react'
import { fileLevels, type Levels } from '../../analysis/impact'

type Props = {
  files: string[]
  failed: Set<string>
  edited: Set<string>
  open: string | null
  levels: Levels
  /** 문제를 푸는 중이면 고른 파일들. 아니면 null */
  picked: Set<string> | null
  onOpen: (path: string) => void
  onToggle: (path: string) => void
}

type Folder = { name: string; folders: Map<string, Folder>; files: string[] }

function toTree(files: string[]): Folder {
  const root: Folder = { name: '', folders: new Map(), files: [] }
  for (const path of files) {
    let folder = root
    for (const name of path.split('/').slice(0, -1)) {
      const next = folder.folders.get(name) ?? {
        name,
        folders: new Map(),
        files: [],
      }
      folder.folders.set(name, next)
      folder = next
    }
    folder.files.push(path)
  }
  return root
}

export function FileTree(props: Props) {
  const [query, setQuery] = useState('')
  const { files } = props
  const levels = useMemo(() => fileLevels(props.levels), [props.levels])
  const word = query.trim().toLowerCase()
  const tree = useMemo(
    () => toTree(files.filter((path) => path.toLowerCase().includes(word))),
    [files, word],
  )

  function renderFile(path: string) {
    const level = levels.get(path)
    const name = path.slice(path.lastIndexOf('/') + 1)
    return (
      <li key={path} className="flex items-center gap-1.5">
        {props.picked && (
          <input
            type="checkbox"
            aria-label={`${path}를 답으로 고르기`}
            checked={props.picked.has(path)}
            onChange={() => props.onToggle(path)}
            className="accent-lamp ml-1"
          />
        )}
        <button
          type="button"
          title={path}
          aria-current={path === props.open}
          onClick={() => props.onOpen(path)}
          className="hover:bg-raised aria-[current=true]:bg-raised flex h-7 min-w-0 flex-1 items-center gap-1.5 rounded px-1.5 text-left font-mono text-xs"
        >
          <span
            aria-hidden
            className={`size-1.5 shrink-0 rounded-full ${level === undefined ? '' : 'bg-lamp'}`}
            style={{ opacity: 1 - Math.min(level ?? 0, 4) * 0.17 }}
          />
          <span className="truncate">{name}</span>
          {level !== undefined && level > 0 && (
            <span className="text-lamp ml-auto shrink-0 font-sans">
              {level}단계
            </span>
          )}
          {props.edited.has(path) && (
            <span className="text-added ml-auto shrink-0 font-sans">
              수정함
            </span>
          )}
          {props.failed.has(path) && (
            <span className="text-removed ml-auto shrink-0 font-sans">
              읽지 못함
            </span>
          )}
        </button>
      </li>
    )
  }

  function renderFolder(folder: Folder) {
    return (
      <>
        {[...folder.folders.values()].map((child) => (
          <li key={child.name}>
            <details open>
              <summary className="text-soft hover:text-ink h-7 truncate px-1.5 font-mono text-xs leading-7">
                {child.name}
              </summary>
              <ul className="border-line ml-2.5 border-l pl-1.5">
                {renderFolder(child)}
              </ul>
            </details>
          </li>
        ))}
        {folder.files.map(renderFile)}
      </>
    )
  }

  const empty = !tree.files.length && !tree.folders.size
  return (
    <nav aria-label="파일 목록" className="flex h-full flex-col">
      <div className="p-2">
        <input
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="파일 찾기"
          aria-label="파일 찾기"
          className="field h-8 w-full"
        />
      </div>
      <ul className="min-h-0 flex-1 overflow-y-auto px-2 pb-4">
        {renderFolder(tree)}
      </ul>
      {empty && <p className="text-soft px-4 pb-4">맞는 파일이 없습니다.</p>}
    </nav>
  )
}
