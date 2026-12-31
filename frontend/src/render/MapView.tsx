import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  type CSSProperties,
  type PointerEvent,
} from 'react'
import type { Change } from '../analysis/edits'
import type { Levels } from '../analysis/impact'
import { EXTERNAL, fileOf, nameOf, type Edge } from '../analysis/types'
import { FLOORS } from '../ui/labels'
import {
  DEPTH,
  NAME_WIDTH,
  OPEN_TITLE,
  type Building,
  type Cell,
  type Folder,
  type MapLayout,
} from './layout'

const MIN_ZOOM = 0.12
const MAX_ZOOM = 4
// 이보다 작아지면 읽을 수 없는 글자는 그리지 않는다.
const NEAR = 0.75
const FAR = 0.5

export type Marks = Map<string, Change['kind']>

type Props = {
  layout: MapLayout
  levels: Levels
  marks: Marks
  links: Edge[]
  linkStyle: 'lit' | 'quiet'
  selected: string | null
  /** 문제에서 고른 파일들 */
  picked: Set<string>
  target: string | null
  onPick: (id: string) => void
  onOpenFolder: (id: string | null) => void
}

type View = { x: number; y: number; k: number }

export function MapView(props: Props) {
  const { layout, levels, links, selected, onPick, onOpenFolder } = props
  const svg = useRef<SVGSVGElement>(null)
  const stage = useRef<SVGGElement>(null)
  const view = useRef<View>({ x: 0, y: 0, k: 1 })
  const moved = useRef(false)

  // 이동과 확대는 React를 거치지 않고 바로 적용해야 큰 지도에서도 끊기지 않는다.
  const show = useCallback((next: View) => {
    view.current = next
    const { x, y, k } = next
    stage.current?.setAttribute('transform', `translate(${x} ${y}) scale(${k})`)
    svg.current?.setAttribute(
      'data-zoom',
      k >= NEAR ? 'near' : k < FAR ? 'far' : 'middle',
    )
  }, [])

  const latest = useRef(layout)
  useEffect(() => {
    latest.current = layout
  }, [layout])

  const fit = useCallback(() => {
    const box = svg.current?.getBoundingClientRect()
    if (!box?.width) return
    const { width, height } = latest.current
    const k = Math.min(
      (box.width - 24) / width,
      // 위쪽 단추와 아래쪽 단추가 지도를 가리지 않게 비워 둔다.
      (box.height - 112) / height,
      1.6,
    )
    show({
      k,
      x: (box.width - width * k) / 2,
      y: 56 + (box.height - 112 - height * k) / 2,
    })
  }, [show])

  // 폴더를 열면 그 폴더를 읽을 수 있는 크기로, 닫으면 전체를 보여준다.
  const opened = layout.foldable
    ? layout.folders.find((folder) => folder.open)?.id
    : undefined
  useEffect(() => {
    const folder = latest.current.folders.find(({ id }) => id === opened)
    const box = svg.current?.getBoundingClientRect()
    if (!folder || !box?.width) return fit()
    const k = Math.min(
      Math.max(
        Math.min(
          (box.width - 32) / folder.width,
          (box.height - 112) / folder.height,
        ),
        0.95,
      ),
      1.3,
    )
    show({
      k,
      x: Math.max((box.width - folder.width * k) / 2, 16) - folder.x * k,
      y: 60 - folder.y * k,
    })
  }, [opened, fit, show])

  const zoom = useCallback(
    (factor: number, at?: { x: number; y: number }) => {
      const box = svg.current?.getBoundingClientRect()
      if (!box) return
      const { x, y, k } = view.current
      const next = Math.min(Math.max(k * factor, MIN_ZOOM), MAX_ZOOM)
      const px = at ? at.x - box.left : box.width / 2
      const py = at ? at.y - box.top : box.height / 2
      show({
        k: next,
        x: px - ((px - x) * next) / k,
        y: py - ((py - y) * next) / k,
      })
    },
    [show],
  )

  useEffect(() => {
    const element = svg.current
    if (!element) return
    // React의 onWheel은 passive라 페이지 확대를 막지 못한다.
    const onWheel = (event: WheelEvent) => {
      event.preventDefault()
      if (event.ctrlKey || event.metaKey) {
        zoom(Math.exp(-event.deltaY * 0.01), {
          x: event.clientX,
          y: event.clientY,
        })
      } else {
        const { x, y, k } = view.current
        show({ x: x - event.deltaX, y: y - event.deltaY, k })
      }
    }
    element.addEventListener('wheel', onWheel, { passive: false })
    return () => element.removeEventListener('wheel', onWheel)
  }, [show, zoom])

  // 파일 목록이나 코드에서 고른 건물이 화면 밖이면 가운데로 데려온다.
  const home = selected ? layout.homes.get(homeOf(selected)) : undefined
  useEffect(() => {
    const box = svg.current?.getBoundingClientRect()
    if (!home || !box?.width) return
    const { x, y, k } = view.current
    const cx = (home.x + home.width / 2) * k + x
    const cy = (home.y + home.height / 2) * k + y
    if (cx > 40 && cy > 40 && cx < box.width - 40 && cy < box.height - 40)
      return
    show({ k, x: x + box.width / 2 - cx, y: y + box.height / 2 - cy })
  }, [home, show])

  function onPointerDown(event: PointerEvent<SVGSVGElement>) {
    if (event.button !== 0) return
    const from = { x: event.clientX, y: event.clientY, view: view.current }
    moved.current = false
    const onMove = (e: globalThis.PointerEvent) => {
      const dx = e.clientX - from.x
      const dy = e.clientY - from.y
      if (!moved.current && Math.hypot(dx, dy) < 4) return
      moved.current = true
      show({ ...from.view, x: from.view.x + dx, y: from.view.y + dy })
    }
    const onUp = () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onUp)
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onUp)
  }

  const pick = useCallback(
    (id: string) => {
      if (!moved.current) onPick(id)
    },
    [onPick],
  )

  const litHomes = useMemo(() => {
    const lit = new Map<string, number>()
    for (const [id, level] of levels) {
      const file = homeOf(id)
      lit.set(file, Math.min(level, lit.get(file) ?? level))
    }
    return lit
  }, [levels])

  const openFolder = useCallback(
    (id: string | null) => {
      if (!moved.current) onOpenFolder(id)
    },
    [onOpenFolder],
  )

  const buildings = useMemo(
    () => [...layout.buildings.values()].sort((a, b) => a.y - b.y),
    [layout],
  )

  return (
    <div className="relative size-full overflow-hidden">
      <svg
        ref={svg}
        role="img"
        aria-label="코드 지도. 왼쪽 파일 목록에서 같은 파일을 키보드로 고를 수 있습니다."
        className={`map size-full ${levels.size ? 'dark-out' : ''}`}
        onPointerDown={onPointerDown}
      >
        <defs>
          <radialGradient id="halo">
            <stop offset="0" stopColor="#ffbe55" stopOpacity="0.6" />
            <stop offset="1" stopColor="#ffbe55" stopOpacity="0" />
          </radialGradient>
        </defs>
        <g ref={stage}>
          <Ground layout={layout} />
          {layout.folders.map(
            (folder) =>
              folder.open && (
                <OpenFolder
                  key={folder.id}
                  folder={folder}
                  onClose={layout.foldable ? openFolder : undefined}
                />
              ),
          )}
          {/* 선은 카드와 건물 뒤로 지나가 이름을 가리지 않는다. */}
          <Links layout={layout} links={links} style={props.linkStyle} />
          {layout.folders.map((folder) => {
            if (folder.open) return null
            const has = (id: string | null) =>
              id !== null && folder.files.includes(homeOf(id))
            return (
              <FolderCard
                key={folder.id}
                folder={folder}
                lit={litHomes}
                picked={props.picked}
                state={
                  has(props.target) ? 'target' : has(selected) ? 'selected' : ''
                }
                onOpen={openFolder}
              />
            )
          })}
          {buildings.map((building) => (
            <BuildingShape
              key={building.id}
              building={building}
              levels={levels}
              marks={props.marks}
              state={
                props.picked.has(building.id)
                  ? 'picked'
                  : props.target && homeOf(props.target) === building.id
                    ? 'target'
                    : home?.id === building.id
                      ? 'selected'
                      : ''
              }
              onPick={pick}
            />
          ))}
        </g>
      </svg>
      <div className="absolute right-3 bottom-3 flex gap-1">
        <button
          type="button"
          className="button w-9 px-0"
          aria-label="축소"
          onClick={() => zoom(1 / 1.4)}
        >
          −
        </button>
        <button
          type="button"
          className="button w-9 px-0"
          aria-label="확대"
          onClick={() => zoom(1.4)}
        >
          +
        </button>
        <button
          type="button"
          className="button"
          onClick={() => {
            onOpenFolder(null)
            fit()
          }}
        >
          전체 보기
        </button>
      </div>
    </div>
  )
}

/** 노드가 들어 있는 건물의 ID */
function homeOf(id: string) {
  return fileOf(id) ?? id
}

const Ground = memo(function Ground({ layout }: { layout: MapLayout }) {
  return layout.floors.map((floor) => {
    const label = FLOORS.find(({ id }) => id === floor.id)
    // 펼친 층은 아주 길어질 수 있어 이름을 위쪽에 둔다.
    const middle = floor.y + Math.min(floor.height / 2, 60)
    return (
      <g key={floor.id}>
        <polygon points={floor.top} fill="#1a232b" />
        <path d={floor.edge} fill={hue(floor.id)} opacity="0.7" />
        <text
          className="floor-name"
          x={NAME_WIDTH - 12}
          y={middle}
          fontSize="19"
          textAnchor="end"
          style={{ fill: hue(floor.id) }}
        >
          {label?.name}
        </text>
        <text
          className="plain"
          x={NAME_WIDTH - 12}
          y={middle + 18}
          fontSize="12.5"
          textAnchor="end"
        >
          {label?.hint}
        </text>
      </g>
    )
  })
})

function folderName({ floor, path }: Folder) {
  return floor === 'external' ? '외부 라이브러리' : path || '최상위 폴더'
}

type FolderCardProps = {
  folder: Folder
  lit: Map<string, number>
  picked: Set<string>
  state: '' | 'selected' | 'target'
  onOpen: (id: string) => void
}

/** 접힌 폴더. 안에 있는 파일에 불이 켜지면 몇 개인지 알려준다. */
const FolderCard = memo(function FolderCard(props: FolderCardProps) {
  const { folder, lit, picked, state, onOpen } = props
  const { width, height, files } = folder
  const levels = files.flatMap((file) => lit.get(file) ?? [])
  const level = levels.length ? Math.min(...levels) : undefined
  const chosen = files.filter((file) => picked.has(file)).length
  const name = folderName(folder)
  const unit = folder.floor === 'external' ? '' : '파일 '
  return (
    <g
      transform={`translate(${folder.x} ${folder.y})`}
      className={`building folder ${level === undefined ? '' : 'lit'} ${chosen ? 'picked' : state}`}
      style={{ '--hue': hue(folder.floor), '--level': level } as CSSProperties}
      onClick={() => onOpen(folder.id)}
    >
      <title>{`${name}: 누르면 펼칩니다`}</title>
      <path
        className="roof"
        d={`M0,0l${DEPTH},${-DEPTH}h${width}l${-DEPTH},${DEPTH}z`}
      />
      <path
        className="side"
        d={`M${width},0l${DEPTH},${-DEPTH}v${height}l${-DEPTH},${DEPTH}z`}
      />
      <rect className="wall" width={width} height={height} />
      <text className="folder-name" x="10" y="18" fontSize="14.5">
        {shortenPath(name, 19)}
      </text>
      <text className="plain" x="10" y="35" fontSize="12.5">
        {unit}
        {files.length.toLocaleString()}개
      </text>
      {(chosen > 0 || levels.length > 0) && (
        <text
          className="lit-count"
          x={width - 10}
          y="35"
          fontSize="12.5"
          textAnchor="end"
        >
          {levels.length > 0 ? `${levels.length}개 켜짐` : `${chosen}개 고름`}
        </text>
      )}
      <path
        className="ring"
        d={`M0,0l${DEPTH},${-DEPTH}h${width}v${height}l${-DEPTH},${DEPTH}h${-width}z`}
      />
    </g>
  )
})

type OpenFolderProps = { folder: Folder; onClose?: (id: null) => void }

const OpenFolder = memo(function OpenFolder(props: OpenFolderProps) {
  const { folder, onClose } = props
  return (
    <g transform={`translate(${folder.x} ${folder.y})`}>
      <rect width={folder.width} height={folder.height} rx="4" fill="#212c36" />
      <g
        className={onClose && 'building'}
        onClick={onClose && (() => onClose(null))}
      >
        <rect width={folder.width} height={OPEN_TITLE} fill="transparent" />
        <text className="folder-name" x="12" y="20" fontSize="14.5">
          {onClose ? '▾ ' : ''}
          {folderName(folder)}
          <tspan className="plain" dx="10" fontSize="12.5">
            {folder.files.length.toLocaleString()}개
            {onClose ? ' · 눌러서 접기' : ''}
          </tspan>
        </text>
      </g>
    </g>
  )
})

function hue(floor: string) {
  return `var(--color-${floor === 'external' ? 'other' : floor})`
}

/** 긴 폴더 경로는 앞쪽 폴더부터 통째로 줄인다. */
function shortenPath(path: string, max: number) {
  let rest = path
  while (rest.length > max - 2 && rest.includes('/')) {
    rest = rest.slice(rest.indexOf('/') + 1)
  }
  return path.length <= max ? path : shorten(`…/${rest}`, max)
}

function shorten(text: string, max: number) {
  return text.length > max ? `…${text.slice(1 - max)}` : text
}

type BuildingProps = {
  building: Building
  levels: Levels
  marks: Marks
  state: '' | 'selected' | 'picked' | 'target'
  onPick: (id: string) => void
}

const BuildingShape = memo(function BuildingShape(props: BuildingProps) {
  const { building, levels, marks, state, onPick } = props
  const { id, width, height, cells } = building
  const isBook = building.floor === 'external'
  const lit = [id, ...cells.map((cell) => cell.id)].flatMap(
    (key) => levels.get(key) ?? [],
  )
  const level = lit.length ? Math.min(...lit) : undefined
  const name = isBook ? id.slice(EXTERNAL.length) : nameOf(id)

  return (
    <g
      transform={`translate(${building.x} ${building.y})`}
      className={`building ${level === undefined ? '' : 'lit'} ${state}`}
      style={
        { '--hue': hue(building.floor), '--level': level } as CSSProperties
      }
      onClick={(event) => {
        const cell = (event.target as Element).closest('[data-id]')
        onPick(cell?.getAttribute('data-id') ?? id)
      }}
    >
      <title>{isBook ? name : id}</title>
      <ellipse
        className="halo"
        cx={width / 2}
        cy={height / 2}
        rx={width * 0.85}
        ry={height * 0.8 + 22}
        fill="url(#halo)"
        pointerEvents="none"
      />
      <path
        className="roof"
        d={`M0,0l${DEPTH},${-DEPTH}h${width}l${-DEPTH},${DEPTH}z`}
      />
      <path
        className="side"
        d={`M${width},0l${DEPTH},${-DEPTH}v${height}l${-DEPTH},${DEPTH}z`}
      />
      <rect className="wall" width={width} height={height} />
      {isBook && <path className="frame" d={`M6,0v${height}M9,0v${height}`} />}
      <text className="file-name" x={isBook ? 16 : 7} y="15.5" fontSize="12">
        {isBook ? name : shorten(name, 20)}
      </text>
      {cells.map((cell) => (
        <Window
          key={cell.id}
          cell={cell}
          level={levels.get(cell.id)}
          mark={marks.get(cell.id)}
        />
      ))}
      {building.hidden > 0 && (
        <text className="member-name" x="7" y={height - 5} fontSize="10">
          외 {building.hidden}개
        </text>
      )}
      <path
        className="ring"
        d={`M0,0l${DEPTH},${-DEPTH}h${width}v${height}l${-DEPTH},${DEPTH}h${-width}z`}
      />
    </g>
  )
})

type WindowProps = {
  cell: Cell
  level: number | undefined
  mark: Change['kind'] | undefined
}

function Window({ cell, level, mark }: WindowProps) {
  const { x, y, width, height, shape } = cell
  const className = [
    'window',
    level === undefined ? '' : 'on',
    mark === 'added' || mark === 'removed' ? mark : '',
  ].join(' ')
  const style = { '--level': level } as CSSProperties
  const fits = Math.floor((width - 8) / 6.1)
  const name = nameOf(cell.id).split('.').pop() ?? ''
  return (
    <g data-id={cell.id}>
      {shape === 'door' ? (
        // API 입구: 위가 둥근 문
        <path
          className={className}
          style={style}
          d={`M${x},${y + height}v${-height + 4}a4,4 0 0 1 4,-4h${width - 8}a4,4 0 0 1 4,4v${height - 4}z`}
        />
      ) : (
        <rect
          className={className}
          style={style}
          x={x}
          y={y}
          width={width}
          height={height}
          rx={shape === 'pill' ? height / 2 : shape === 'room' ? 0.5 : 1}
        />
      )}
      <text className="member-name" x={x + 5} y={y + 9.8} fontSize="10">
        {name.length > fits ? `${name.slice(0, fits - 1)}…` : name}
      </text>
      {shape === 'table' && (
        // DB 테이블: 머리줄 아래에 칸 나눔 선
        <path
          className="frame"
          pointerEvents="none"
          d={`M${x + width - 21},${y}v${height}M${x + width - 14},${y}v${height}M${x + width - 7},${y}v${height}M${x + width - 21},${y + height / 2}h21`}
        />
      )}
      {(shape === 'box' || shape === 'door' || shape === 'table') &&
        level === 0 && (
          <rect
            x={x}
            y={y}
            width={width}
            height={height}
            fill="none"
            stroke="#fff"
            strokeWidth="0.5"
            pointerEvents="none"
          />
        )}
    </g>
  )
}

const MAX_LINKS = 400
const MAX_LINK_WIDTH = 5

type LinksProps = { layout: MapLayout; links: Edge[]; style: 'lit' | 'quiet' }

/** 같은 두 자리(건물·폴더) 사이의 연결은 하나로 합치고, 많을수록 굵게 그린다. 추정한 연결뿐이면 점선이다. */
const Links = memo(function Links({ layout, links, style }: LinksProps) {
  const pairs = new Map<string, { edge: Edge; count: number }>()
  for (const edge of links) {
    const from = layout.homes.get(homeOf(edge.from))?.id
    const to = layout.homes.get(homeOf(edge.to))?.id
    if (!from || !to || from === to) continue
    const key = `${from} ${to}`
    const known = pairs.get(key)
    pairs.set(key, {
      edge: known?.edge.confidence === 'exact' ? known.edge : edge,
      count: (known?.count ?? 0) + 1,
    })
  }
  const shown = [...pairs].sort((a, b) => b[1].count - a[1].count)
  return shown.slice(0, MAX_LINKS).map(([key, { edge, count }]) => {
    const a = layout.homes.get(homeOf(edge.from))
    const b = layout.homes.get(homeOf(edge.to))
    if (!a || !b) return null
    const ax = a.x + a.width / 2
    const ay = a.y + a.height / 2
    const bx = b.x + b.width / 2
    const by = b.y + b.height / 2
    const bend = Math.min(Math.hypot(bx - ax, by - ay) * 0.25, 90)
    return (
      <path
        key={key}
        className={`link ${style === 'quiet' ? 'quiet' : ''} ${edge.confidence}`}
        strokeOpacity={pairs.size > 60 ? 0.35 : 1}
        strokeWidth={Math.min(1.3 + Math.log2(count) * 0.5, MAX_LINK_WIDTH)}
        d={`M${ax},${ay}Q${(ax + bx) / 2 + bend},${(ay + by) / 2 - bend} ${bx},${by}`}
      />
    )
  })
})
