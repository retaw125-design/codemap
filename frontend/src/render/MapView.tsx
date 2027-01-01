import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent,
} from 'react'
import type { Change } from '../analysis/edits'
import type { Levels } from '../analysis/impact'
import { EXTERNAL, fileOf, nameOf, type Edge } from '../analysis/types'
import { FLOORS } from '../ui/labels'
import { EDGE, keepInPlace, revealFolder, type View } from './camera'
import {
  DEPTH,
  NAME_WIDTH,
  OPEN_TITLE,
  type Box,
  type Building,
  type Cell,
  type Folder,
  type MapLayout,
} from './layout'
import { Links } from './Links'

const MIN_ZOOM = 0.12
const MAX_ZOOM = 4
// 이보다 작아지면 읽을 수 없는 글자는 그리지 않는다.
const NEAR = 0.75
const FAR = 0.5
const GLIDE_MS = 280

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

export function MapView(props: Props) {
  const { layout, levels, links, selected, onPick, onOpenFolder } = props
  const svg = useRef<SVGSVGElement>(null)
  const stage = useRef<SVGGElement>(null)
  const view = useRef<View>({ x: 0, y: 0, k: 1 })
  const moved = useRef(false)
  const drawn = useRef(layout)

  const gliding = useRef(0)
  // 폴더를 펼치기 직전의 화면. 접으면 이 화면으로 돌아간다.
  const beforeOpen = useRef<View | null>(null)
  const [hovered, setHovered] = useState<string | null>(null)

  // 이동과 확대는 React를 거치지 않고 바로 적용해야 큰 지도에서도 끊기지 않는다.
  const show = useCallback((next: View) => {
    cancelAnimationFrame(gliding.current)
    view.current = next
    const { x, y, k } = next
    stage.current?.setAttribute('transform', `translate(${x} ${y}) scale(${k})`)
    svg.current?.setAttribute(
      'data-zoom',
      k >= NEAR ? 'near' : k < FAR ? 'far' : 'middle',
    )
  }, [])

  // 화면이 저절로 움직일 때는 어디로 가는지 눈으로 따라갈 수 있게 미끄러진다.
  const glide = useCallback(
    (to: View) => {
      if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
        return show(to)
      }
      const from = view.current
      const began = performance.now()
      const step = (now: number) => {
        const t = Math.min(Math.max((now - began) / GLIDE_MS, 0), 1)
        const eased = 1 - (1 - t) ** 3
        const at = (key: keyof View) =>
          from[key] + (to[key] - from[key]) * eased
        show({ x: at('x'), y: at('y'), k: at('k') })
        if (t < 1) gliding.current = requestAnimationFrame(step)
      }
      cancelAnimationFrame(gliding.current)
      gliding.current = requestAnimationFrame(step)
    },
    [show],
  )
  useEffect(() => () => cancelAnimationFrame(gliding.current), [])

  const whole = useCallback((): View | null => {
    const box = svg.current?.getBoundingClientRect()
    if (!box?.width) return null
    const { width, height } = drawn.current
    const k = Math.min(
      (box.width - 24) / width,
      (box.height - EDGE * 2) / height,
      1.6,
    )
    return {
      k,
      x: (box.width - width * k) / 2,
      y: EDGE + (box.height - EDGE * 2 - height * k) / 2,
    }
  }, [])

  useLayoutEffect(() => {
    const start = whole()
    if (start) show(start)
  }, [whole, show])

  // 그리기 전에 누른 카드를 제자리에 붙들어야 화면이 튀지 않는다.
  useLayoutEffect(() => {
    const before = drawn.current
    drawn.current = layout
    const was = before.folders.find((f) => f.foldable && f.open)
    const now = layout.folders.find((f) => f.foldable && f.open)
    const box = svg.current?.getBoundingClientRect()
    if (was?.id === now?.id || !box?.width) return
    if (!was) beforeOpen.current = view.current

    const id = (now ?? was)!.id
    const from = before.folders.find((f) => f.id === id)
    const to = layout.folders.find((f) => f.id === id)
    if (from && to) show(keepInPlace(view.current, from, to))
    const next = now
      ? revealFolder(view.current, now, box)
      : (beforeOpen.current ?? whole())
    if (next) glide(next)
  }, [layout, show, glide, whole])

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
  // 고른 것이 바뀔 때만 움직인다. 폴더를 접고 펼칠 때도 움직이면 보던 곳을 잃는다.
  useEffect(() => {
    const home = selected && drawn.current.homes.get(homeOf(selected))
    const box = svg.current?.getBoundingClientRect()
    if (!home || !box?.width) return
    const { x, y, k } = view.current
    const left = home.x * k + x
    const top = home.y * k + y
    const [width, height] = [home.width * k, home.height * k]
    if (
      left + width > 40 &&
      top + height > EDGE &&
      left < box.width - 40 &&
      top < box.height - EDGE
    )
      return
    glide({
      k,
      x: x + (box.width - width) / 2 - left,
      y: y + (box.height - height) / 2 - top,
    })
  }, [selected, glide])

  function onPointerDown(event: PointerEvent<SVGSVGElement>) {
    if (event.button !== 0) return
    cancelAnimationFrame(gliding.current)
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

  const core = selected ?? props.target
  const chosen = (core && layout.homes.get(homeOf(core))?.id) || null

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
        onPointerOver={(event) => {
          const at = (event.target as Element).closest('[data-home]')
          setHovered(at?.getAttribute('data-home') ?? null)
        }}
        onPointerLeave={() => setHovered(null)}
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
              folder.area && (
                <OpenFolder
                  key={folder.id}
                  folder={folder}
                  area={folder.area}
                  onClose={openFolder}
                />
              ),
          )}
          {layout.folders.map((folder) => {
            if (!folder.foldable) return null
            const has = (id: string | null) =>
              id !== null && !folder.open && folder.files.includes(homeOf(id))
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
                    : selected && homeOf(selected) === building.id
                      ? 'selected'
                      : ''
              }
              onPick={pick}
            />
          ))}
          {/* 어디서 어디로 가는지 보이도록 카드와 건물 위에 그린다. */}
          <Links
            layout={layout}
            links={links}
            style={props.linkStyle}
            hovered={hovered}
            selected={chosen}
          />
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
            // 접은 뒤의 전체 크기는 접고 나서야 알 수 있다.
            beforeOpen.current = null
            onOpenFolder(null)
            const next = whole()
            if (next) glide(next)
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
  onOpen: (id: string | null) => void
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
      data-home={folder.open ? undefined : folder.id}
      className={`building folder ${folder.open ? 'open' : ''} ${level === undefined ? '' : 'lit'} ${chosen ? 'picked' : state}`}
      style={{ '--hue': hue(folder.floor), '--level': level } as CSSProperties}
      onClick={() => onOpen(folder.open ? null : folder.id)}
    >
      <title>{`${name}: 누르면 ${folder.open ? '접습니다' : '펼칩니다'}`}</title>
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
        {files.length.toLocaleString()}개{folder.open && ' · 펼침'}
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

type OpenFolderProps = {
  folder: Folder
  area: Box
  onClose: (id: null) => void
}

const OpenFolder = memo(function OpenFolder(props: OpenFolderProps) {
  const { folder, area, onClose } = props
  const { foldable } = folder
  return (
    <g className="open-folder">
      {foldable && (
        // 어느 카드에서 펼쳐졌는지 카드와 이어서 보여준다.
        <rect
          x={folder.x}
          y={folder.y}
          width={folder.width}
          height={area.y - folder.y + 4}
        />
      )}
      <rect {...area} rx="4" />
      <g
        transform={`translate(${area.x} ${area.y})`}
        className={foldable ? 'building' : undefined}
        onClick={foldable ? () => onClose(null) : undefined}
      >
        <rect width={area.width} height={OPEN_TITLE} fillOpacity="0" />
        <text className="folder-name" x="12" y="20" fontSize="14.5">
          {foldable ? '▾ ' : ''}
          {folderName(folder)}
          <tspan className="plain" dx="10" fontSize="12.5">
            {folder.files.length.toLocaleString()}개
            {foldable ? ' · 눌러서 접기' : ''}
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
      data-home={id}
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
