import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import stdlibNames from '../../../../shared/python-stdlib.json'
import { compare, type FileEdit } from '../../analysis/edits'
import { impact, type Levels } from '../../analysis/impact'
import { loadExtractor } from '../../analysis/loadExtractor'
import { fileOf, type Edge, type Graph } from '../../analysis/types'
import {
  api,
  toApiError,
  unwrap,
  type ApiError,
  type AttemptResult,
  type Question,
} from '../../api/client'
import { arrange, layoutMap, membersByFile, refit } from '../../render/layout'
import { MapView, type Marks } from '../../render/MapView'
import { ErrorNote } from '../../ui/ErrorNote'
import { ComparePanel } from './ComparePanel'
import { FileTree } from './FileTree'
import { ImpactPanel } from './ImpactPanel'
import { PracticePanel } from './PracticePanel'

const CodeEditor = lazy(() => import('./CodeEditor'))

const STDLIB = new Set(stdlibNames)
const TYPING_PAUSE_MS = 350
const NO_LEVELS: Levels = new Map()
const NO_FILES = new Set<string>()

const TABS = [
  { id: 'impact', name: '영향' },
  { id: 'compare', name: '내 수정' },
  { id: 'practice', name: '문제' },
] as const
type Tab = (typeof TABS)[number]['id']

type Props = { analysisId: number; graph: Graph }

export function Workspace({ analysisId, graph: base }: Props) {
  const [tab, setTab] = useState<Tab>('impact')
  const [selected, setSelected] = useState<string | null>(null)
  const [openFile, setOpenFile] = useState<string | null>(null)
  const [reveal, setReveal] = useState<{ line: number } | null>(null)
  const [allLinks, setAllLinks] = useState(false)
  const [openFolder, setOpenFolder] = useState<string | null>(null)
  const [columns] = useState(cardColumns)
  const layout = useMemo(
    () => layoutMap(base, openFolder, columns),
    [base, openFolder, columns],
  )

  const [question, setQuestion] = useState<Question | null>(null)
  const [picked, setPicked] = useState(NO_FILES)
  const [result, setResult] = useState<AttemptResult | null>(null)

  const { source, error, retry } = useSource(analysisId, openFile)
  const { drafts, edits, unread, change, revert } = useDrafts()

  const comparison = useMemo(
    () => (edits.size ? compare(base, edits, STDLIB) : null),
    [base, edits],
  )
  const graph = comparison?.graph ?? base
  const answering = tab === 'practice' && question !== null && !result

  const levels = useMemo(() => {
    if (tab === 'compare') return comparison?.levels ?? NO_LEVELS
    if (tab === 'impact')
      return selected ? impact(graph, [selected]) : NO_LEVELS
    if (!result || !question) return NO_LEVELS
    return question.target_node_id
      ? impact(base, [question.target_node_id])
      : new Map(result.answer_files.map((path) => [path, 0]))
  }, [tab, selected, graph, base, comparison, question, result])

  const links = useMemo(() => {
    if (!levels.size) {
      return allLinks ? graph.edges.filter((edge) => fileOf(edge.to)) : []
    }
    // 원본 기준으로 불을 켜는 화면에서는 끊어진 연결도 원본 그래프에 그대로 있다.
    const source = tab === 'impact' ? graph : base
    return source.edges.filter((edge) => isStep(edge, levels))
  }, [levels, allLinks, graph, base, tab])

  const marks: Marks = useMemo(
    () =>
      new Map(
        tab === 'compare' ? comparison?.changes.map((c) => [c.id, c.kind]) : [],
      ),
    [tab, comparison],
  )

  // 편집본의 창문을 원본 지도 위에 겹친다. 없어진 것도 점선으로 남긴다.
  const shownLayout = useMemo(() => {
    if (!comparison) return layout
    const before = membersByFile(base)
    const after = membersByFile(comparison.graph)
    const buildings = new Map(layout.buildings)
    for (const path of edits.keys()) {
      const building = layout.buildings.get(path)
      if (!building) continue
      const removed = new Set(
        comparison.changes.filter((c) => c.kind === 'removed').map((c) => c.id),
      )
      const { cells, rows, hidden } = arrange([
        ...(after.get(path) ?? []),
        ...(before.get(path) ?? []).filter((node) => removed.has(node.id)),
      ])
      buildings.set(path, refit(building, cells, rows, hidden))
    }
    return { ...layout, buildings }
  }, [layout, base, comparison, edits])

  // 이름이 바뀐 노드는 새 이름으로도 켜져 있어야 한다.
  const shownLevels = useMemo(() => {
    if (tab !== 'compare' || !comparison) return levels
    const next = new Map(levels)
    for (const { id, kind } of comparison.changes) {
      if (kind !== 'removed') next.set(id, 0)
    }
    return next
  }, [tab, comparison, levels])

  const select = useCallback(
    (id: string) => {
      const file = fileOf(id)
      setSelected(id)
      if (!file) return
      setOpenFile(file)
      const node = graph.nodes.find((n) => n.id === id)
      setReveal({ line: node?.span[0] ?? 1 })
    },
    [graph],
  )

  const target = question?.target_node_id ?? null
  const targetFile = target && fileOf(target)
  const toggle = useCallback(
    (path: string) => {
      // 문제에 나온 파일은 답이 될 수 없다.
      if (path === targetFile) return
      setPicked((current) => {
        const next = new Set(current)
        if (!next.delete(path)) next.add(path)
        return next
      })
    },
    [targetFile],
  )

  const onMapPick = useCallback(
    (id: string) => {
      const file = fileOf(id)
      if (!answering) return select(id)
      if (!file) return
      toggle(file)
      setOpenFile(file)
      setReveal({ line: 1 })
    },
    [answering, select, toggle],
  )

  const files = base.module_index.files
  const failed = useMemo(() => new Set(base.failed_files), [base])
  const edited = useMemo(() => new Set(drafts.keys()), [drafts])

  const litLines = useMemo(
    () =>
      graph.nodes
        .filter(
          (node) =>
            node.file === openFile &&
            (node.kind === 'method' || node.kind === 'function') &&
            shownLevels.has(node.id),
        )
        .map((node) => node.span as [number, number]),
    [graph, openFile, shownLevels],
  )

  function onCursor(line: number) {
    if (tab !== 'impact' || !openFile) return
    let inner: Graph['nodes'][number] | undefined
    for (const node of graph.nodes) {
      const [start, end] = node.span
      if (node.file !== openFile || line < start || line > end) continue
      if (!inner || end - start <= inner.span[1] - inner.span[0]) inner = node
    }
    if (inner) setSelected(inner.id)
  }

  function onEdit(value: string) {
    if (!openFile || source === undefined) return
    change(openFile, source, value)
    if (tab === 'impact') setTab('compare')
  }

  const text = openFile ? (drafts.get(openFile) ?? source) : undefined

  return (
    <div className="grid min-h-0 flex-1 grid-cols-[15rem_minmax(0,1fr)_minmax(22rem,30%)]">
      <aside className="border-line bg-panel min-h-0 border-r">
        <FileTree
          files={files}
          failed={failed}
          edited={edited}
          open={openFile}
          levels={levels}
          picked={answering ? picked : null}
          onOpen={select}
          onToggle={toggle}
        />
      </aside>

      <main className="relative min-h-0 min-w-0">
        <MapView
          layout={shownLayout}
          levels={shownLevels}
          marks={marks}
          links={links}
          linkStyle={levels.size ? 'lit' : 'quiet'}
          selected={tab === 'practice' ? null : selected}
          picked={tab === 'practice' ? picked : NO_FILES}
          target={tab === 'practice' ? target : null}
          onPick={onMapPick}
          onOpenFolder={setOpenFolder}
        />
        <div className="absolute top-3 left-3 flex flex-wrap gap-2">
          <label className="button gap-2">
            <input
              type="checkbox"
              checked={allLinks}
              onChange={(event) => setAllLinks(event.target.checked)}
              className="accent-lamp"
            />
            모든 연결 보기
          </label>
          {selected && tab === 'impact' && (
            <button
              type="button"
              className="button"
              onClick={() => setSelected(null)}
            >
              불 끄기
            </button>
          )}
          {links.length > 0 && (
            <p className="text-soft bg-night/80 self-center rounded px-2 py-1 text-xs">
              점은 쓰는 쪽, 화살표는 쓰이는 쪽입니다. 카드를 가리키면 그 연결만
              또렷해집니다.
            </p>
          )}
        </div>
        {failed.size > 0 && (
          <p className="text-soft absolute bottom-4 left-4 text-xs">
            문법 오류로 읽지 못한 파일이 {failed.size}개 있습니다.
          </p>
        )}
      </main>

      <aside className="border-line bg-panel flex min-h-0 flex-col border-l">
        <div role="tablist" className="border-line flex border-b px-2">
          {TABS.map(({ id, name }) => (
            <button
              key={id}
              type="button"
              role="tab"
              id={`tab-${id}`}
              aria-selected={tab === id}
              aria-controls="panel"
              onClick={() => setTab(id)}
              className="text-soft hover:text-ink aria-selected:border-lamp aria-selected:text-ink -mb-px border-b-2 border-transparent px-3 py-2.5 font-medium"
            >
              {name}
              {id === 'compare' && edited.size > 0 && (
                <span className="text-added ml-1 tabular-nums">
                  {edited.size}
                </span>
              )}
            </button>
          ))}
        </div>
        <div
          role="tabpanel"
          id="panel"
          aria-labelledby={`tab-${tab}`}
          className="min-h-0 flex-1 overflow-y-auto p-4"
        >
          {tab === 'impact' && (
            <ImpactPanel
              graph={graph}
              selected={selected}
              levels={levels}
              onSelect={select}
            />
          )}
          {tab === 'compare' && (
            <ComparePanel
              comparison={comparison}
              unread={unread}
              edited={[...edited]}
              onSelect={select}
              onRevert={revert}
            />
          )}
          {/* 다른 탭에 다녀와도 쓰던 이유가 남도록 숨기기만 한다. */}
          <div hidden={tab !== 'practice'}>
            <PracticePanel
              analysisId={analysisId}
              question={question}
              picked={picked}
              result={result}
              onQuestion={(next) => {
                setQuestion(next)
                setPicked(NO_FILES)
                setResult(null)
                if (next.target_node_id) select(next.target_node_id)
              }}
              onResult={setResult}
              onToggle={toggle}
              onOpen={select}
            />
          </div>
        </div>
        {openFile && (
          <section
            aria-label="코드"
            className="border-line flex h-[52%] min-h-0 flex-col border-t"
          >
            <h2 className="text-soft truncate px-3 py-2 font-mono text-xs">
              {openFile}
            </h2>
            {error && (
              <div className="p-3">
                <ErrorNote error={error} onRetry={retry} />
              </div>
            )}
            {text !== undefined && (
              <div className="min-h-0 flex-1">
                <Suspense
                  fallback={
                    <p className="text-soft px-3">편집기를 여는 중입니다…</p>
                  }
                >
                  <CodeEditor
                    path={openFile}
                    value={text}
                    litLines={litLines}
                    reveal={reveal}
                    onChange={onEdit}
                    onCursor={onCursor}
                  />
                </Suspense>
              </div>
            )}
          </section>
        )}
      </aside>
    </div>
  )
}

/** 양옆 패널을 뺀 지도 폭에 읽을 수 있는 크기로 들어가는 폴더 카드 수 */
function cardColumns() {
  const width = window.innerWidth
  const map = width - 240 - Math.max(352, width * 0.3)
  return Math.min(Math.max(Math.floor((map - 170) / 185), 2), 6)
}

/** 영향이 한 단계 번지는 연결인지 */
function isStep(edge: Edge, levels: Levels) {
  const from = levels.get(edge.from)
  const to = levels.get(edge.to)
  return from !== undefined && to !== undefined && from === to + 1
}

function useSource(analysisId: number, path: string | null) {
  const [sources, setSources] = useState(new Map<string, string>())
  const [failure, setFailure] = useState<{ path: string; error: ApiError }>()
  const [round, setRound] = useState(0)
  const known = path !== null && sources.has(path)

  useEffect(() => {
    if (!path || known) return
    let stopped = false
    unwrap(
      api.GET('/api/analyses/{analysis_id}/source', {
        params: { path: { analysis_id: analysisId }, query: { path } },
      }),
    ).then(
      ({ content }) => {
        if (stopped) return
        // 편집기와 비교할 때 줄바꿈 문자 차이가 수정으로 보이지 않게 맞춘다.
        const text = content.replace(/\r\n?/g, '\n')
        setSources((current) => new Map(current).set(path, text))
        setFailure(undefined)
      },
      (reason: unknown) => {
        if (!stopped) setFailure({ path, error: toApiError(reason) })
      },
    )
    return () => {
      stopped = true
    }
  }, [analysisId, path, known, round])

  return {
    source: path ? sources.get(path) : undefined,
    error: failure?.path === path ? failure?.error : undefined,
    retry: () => {
      setFailure(undefined)
      setRound((n) => n + 1)
    },
  }
}

/** 고친 원문(drafts)과, 타이핑이 멈춘 뒤 다시 분석한 결과(edits) */
function useDrafts() {
  const [drafts, setDrafts] = useState(new Map<string, string>())
  const [edits, setEdits] = useState(new Map<string, FileEdit>())
  const [unread, setUnread] = useState<string[]>([])
  const timers = useRef(new Map<string, number>())

  useEffect(() => {
    const pending = timers.current
    return () => pending.forEach((timer) => window.clearTimeout(timer))
  }, [])

  const revert = useCallback((path: string) => {
    window.clearTimeout(timers.current.get(path))
    const without = <T,>(current: Map<string, T>) => {
      const next = new Map(current)
      next.delete(path)
      return next
    }
    setDrafts(without)
    setEdits(without)
    setUnread((list) => list.filter((p) => p !== path))
  }, [])

  const change = useCallback(
    (path: string, original: string, value: string) => {
      if (value === original) return revert(path)
      setDrafts((current) => new Map(current).set(path, value))
      window.clearTimeout(timers.current.get(path))
      const timer = window.setTimeout(() => {
        void loadExtractor().then((extract) => {
          if (timers.current.get(path) !== timer) return
          const before = extract(original)
          const after = extract(value)
          setUnread((list) => [
            ...list.filter((p) => p !== path),
            ...(after ? [] : [path]),
          ])
          if (before && after) {
            setEdits((current) => new Map(current).set(path, { before, after }))
          }
        })
      }, TYPING_PAUSE_MS)
      timers.current.set(path, timer)
    },
    [revert],
  )

  return { drafts, edits, unread, change, revert }
}
