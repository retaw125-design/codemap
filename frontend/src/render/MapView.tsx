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
  type Building,
  type Cell,
  type MapLayout,
} from './layout'

const MIN_ZOOM = 0.12
const MAX_ZOOM = 6
const NEAR = 1.8
const FAR = 0.55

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
}

type View = { x: number; y: number; k: number }

export function MapView(props: Props) {
  const { layout, levels, links, selected, onPick } = props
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

  const fit = useCallback(() => {
    const box = svg.current?.getBoundingClientRect()
    if (!box?.width) return
    const k = Math.min(
      (box.width - 32) / layout.width,
      (box.height - 72) / layout.height,
      1.6,
    )
    show({
      k,
      x: (box.width - layout.width * k) / 2,
      y: (box.height - layout.height * k) / 2,
    })
  }, [layout, show])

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

  useEffect(fit, [fit])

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
  const selectedBuilding = selected && layout.buildings.get(homeOf(selected))
  useEffect(() => {
    const box = svg.current?.getBoundingClientRect()
    if (!selectedBuilding || !box?.width) return
    const { x, y, k } = view.current
    const cx = (selectedBuilding.x + selectedBuilding.width / 2) * k + x
    const cy = (selectedBuilding.y + selectedBuilding.height / 2) * k + y
    if (cx > 40 && cy > 40 && cx < box.width - 40 && cy < box.height - 40)
      return
    show({ k, x: x + box.width / 2 - cx, y: y + box.height / 2 - cy })
  }, [selectedBuilding, show])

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
                    : selectedBuilding === building
                      ? 'selected'
                      : ''
              }
              onPick={pick}
            />
          ))}
          <Links layout={layout} links={links} style={props.linkStyle} />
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
        <button type="button" className="button" onClick={fit}>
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
    const middle = floor.y + floor.height / 2
    return (
      <g key={floor.id}>
        <polygon points={floor.top} fill="#1a232b" />
        <path d={floor.edge} fill={hue(floor.id)} opacity="0.55" />
        {floor.districts.map((district) => (
          <g key={district.name}>
            {district.name && (
              <polygon points={district.points} fill="#212c36" />
            )}
            <text
              className="folder-path"
              x={district.x}
              y={district.y}
              fontSize="8.5"
              opacity="0.75"
            >
              {shorten(district.name, Math.floor(district.width / 5.6))}
            </text>
            <text
              className="folder-name"
              x={district.x}
              y={district.y}
              fontSize="17"
              opacity="0.8"
            >
              {shorten(
                district.name.split('/').slice(-3, -1).join('/'),
                Math.floor(district.width / 11.5),
              )}
            </text>
          </g>
        ))}
        <text
          className="floor-name"
          x={NAME_WIDTH - 34}
          y={middle}
          fontSize="32"
          textAnchor="end"
          style={{ fill: hue(floor.id) }}
        >
          {label?.name}
        </text>
        <text
          x={NAME_WIDTH - 34}
          y={middle + 23}
          fontSize="15"
          textAnchor="end"
          opacity="0.75"
          style={{ fontFamily: 'var(--font-sans)' }}
        >
          {label?.hint}
        </text>
      </g>
    )
  })
})

function hue(floor: string) {
  return `var(--color-${floor === 'external' ? 'other' : floor})`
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
      <text className="file-name" x={isBook ? 14 : 5} y="10.5" fontSize="8.5">
        {shorten(name, 20)}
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
        <text
          className="member-name"
          x="6"
          y={height - 3.5}
          fontSize="5"
          opacity="0.75"
        >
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
  const fits = Math.floor((width - 10) / 3.1)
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
      <text className="member-name" x={x + 5} y={y + 5.2} fontSize="5">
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

type LinksProps = { layout: MapLayout; links: Edge[]; style: 'lit' | 'quiet' }

/** 같은 두 건물 사이의 연결은 하나로 그린다. 추정한 연결뿐이면 점선이다. */
const Links = memo(function Links({ layout, links, style }: LinksProps) {
  const pairs = new Map<string, Edge>()
  for (const edge of links) {
    const from = homeOf(edge.from)
    const to = homeOf(edge.to)
    const key = `${from}|${to}`
    if (from === to || pairs.get(key)?.confidence === 'exact') continue
    pairs.set(key, { ...edge, from, to })
  }
  return [...pairs.entries()].slice(0, MAX_LINKS).map(([key, edge]) => {
    const a = layout.buildings.get(edge.from)
    const b = layout.buildings.get(edge.to)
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
        d={`M${ax},${ay}Q${(ax + bx) / 2 + bend},${(ay + by) / 2 - bend} ${bx},${by}`}
      />
    )
  })
})
