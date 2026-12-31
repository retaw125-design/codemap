import type { ELK as ElkType, ElkNode } from 'elkjs/lib/elk-api'
import { EXTERNAL, type Graph, type GraphNode } from '../analysis/types'
import { FLOORS, type Floor } from '../ui/labels'

// 지도 좌표: 화면과 같은 방향이고, 바닥의 뒤쪽일수록 오른쪽으로 밀려 비스듬해 보인다.

export const DEPTH = 7 // 건물 옆면과 지붕의 깊이
export const ROW = 9 // 창문 한 줄의 높이
export const SIGN = 15 // 파일 이름이 들어가는 간판 높이
const WALL_WIDTH = 112
const BOOK_HEIGHT = 16
const MAX_ROWS = 18
// 가장 높은 건물이 옆 구역으로 넘어가지 않을 만큼만 기울인다 (여백 26 > 높이 180 × 기울기).
const SHEAR = 0.12
const FLOOR_GAP = 34
const FLOOR_THICKNESS = 7
export const NAME_WIDTH = 185 // 층 이름이 들어가는 왼쪽 여백

/** 벽에 난 창문 하나: 함수·클래스·메서드 */
export type Cell = {
  id: string
  shape: 'pill' | 'door' | 'table' | 'box' | 'room'
  x: number
  y: number
  width: number
  height: number
}

export type Building = {
  id: string
  floor: Floor
  x: number
  y: number
  width: number
  height: number
  cells: Cell[]
  hidden: number
}

export type District = {
  name: string
  points: string
  x: number
  y: number
  width: number
}

export type FloorPlate = {
  id: Floor
  y: number
  height: number
  top: string
  edge: string
  districts: District[]
}

export type MapLayout = {
  width: number
  height: number
  floors: FloorPlate[]
  buildings: Map<string, Building>
}

/** 정의들을 벽의 창문으로 늘어놓는다. 클래스는 칸이 나뉜 상자, 메서드는 그 안의 칸이다. */
export function arrange(members: GraphNode[]): {
  cells: Cell[]
  rows: number
  hidden: number
} {
  const local = (node: GraphNode) => node.id.split('::')[1] ?? ''
  const ordered = [...members].sort((a, b) => a.span[0] - b.span[0])
  const top = ordered.filter((node) => !local(node).includes('.'))
  const inner = new Map<string, GraphNode[]>()
  for (const node of ordered) {
    const [owner = '', method, ...deeper] = local(node).split('.')
    if (method && !deeper.length) {
      inner.set(owner, [...(inner.get(owner) ?? []), node])
    }
  }

  const cells: Cell[] = []
  const inset = 5
  const width = WALL_WIDTH - inset * 2
  let rows = 0
  let hidden = 0
  for (const node of top) {
    const rooms = node.kind === 'class' ? (inner.get(local(node)) ?? []) : []
    const needed = 1 + Math.ceil(rooms.length / 2)
    if (rows + needed > MAX_ROWS && rows > 0) {
      hidden += 1 + rooms.length
      continue
    }
    const y = SIGN + rows * ROW
    const shape =
      node.role === 'db_model'
        ? 'table'
        : node.role === 'api_endpoint'
          ? 'door'
          : node.kind === 'class'
            ? 'box'
            : 'pill'
    cells.push({ id: node.id, shape, x: inset, y, width, height: ROW - 2 })
    const shown = rooms.slice(0, (MAX_ROWS - 1) * 2)
    hidden += rooms.length - shown.length
    shown.forEach((room, i) => {
      cells.push({
        id: room.id,
        shape: 'room',
        x: inset + (i % 2) * (width / 2 + 0.5),
        y: y + ROW * (1 + Math.floor(i / 2)) - 1,
        width: width / 2 - 0.5,
        height: ROW - 2,
      })
    })
    rows += Math.min(needed, MAX_ROWS)
  }
  return { cells, rows, hidden }
}

export function membersByFile(graph: Graph): Map<string, GraphNode[]> {
  const files = new Map<string, GraphNode[]>()
  for (const node of graph.nodes) {
    if (!node.file || !node.id.includes('::')) continue
    const list = files.get(node.file)
    if (list) list.push(node)
    else files.set(node.file, [node])
  }
  return files
}

type Elk = Pick<ElkType, 'layout'>

export async function layoutMap(graph: Graph, elk: Elk): Promise<MapLayout> {
  const members = membersByFile(graph)
  const floors = new Map<Floor, Map<string, Building[]>>()
  for (const node of graph.nodes) {
    const isBook = node.kind === 'external'
    if (!isBook && node.kind !== 'module') continue
    const floor: Floor = isBook ? 'external' : node.layer
    const folder = isBook ? '' : node.id.slice(0, node.id.lastIndexOf('/') + 1)
    const { cells, rows, hidden } = arrange(members.get(node.id) ?? [])
    const districts = floors.get(floor) ?? new Map<string, Building[]>()
    floors.set(floor, districts)
    districts.set(folder, [
      ...(districts.get(folder) ?? []),
      {
        id: node.id,
        floor,
        x: 0,
        y: 0,
        width: isBook
          ? 22 + node.id.slice(EXTERNAL.length).length * 5.6
          : WALL_WIDTH,
        height: isBook
          ? BOOK_HEIGHT
          : SIGN + rows * ROW + (rows ? 3 : 0) + (hidden ? ROW : 0),
        cells,
        hidden,
      },
    ])
  }

  const all = [...floors.values()].flatMap((d) => [...d.values()].flat())
  const area = all.reduce((sum, b) => sum + (b.width + 24) * (b.height + 30), 0)
  const target = Math.min(Math.max(Math.sqrt(area * 0.8), 520), 3200)

  const plans: { id: Floor; plan: ElkNode; buildings: Building[] }[] = []
  for (const { id } of FLOORS) {
    const districts = floors.get(id)
    if (!districts) continue
    const buildings = [...districts.values()].flat()
    const floorArea = buildings.reduce(
      (sum, b) => sum + (b.width + 24) * (b.height + 30),
      0,
    )
    const plan = await elk.layout({
      id,
      layoutOptions: {
        'elk.algorithm': 'rectpacking',
        'elk.aspectRatio': String(Math.max((target * target) / floorArea, 1)),
        'elk.spacing.nodeNode': '14',
        'elk.padding': '[top=14,left=14,bottom=12,right=14]',
      },
      children: [...districts].map(([folder, list]) => ({
        id: `${id}|${folder}`,
        layoutOptions: {
          'elk.algorithm': 'rectpacking',
          // 줄 안에서 위아래로 쌓지 않게 해, 한 줄의 건물이 같은 바닥에 서게 한다.
          'elk.rectpacking.packing.strategy': 'SIMPLE',
          'elk.aspectRatio': String(
            Math.max(Math.min(list.length, 8) * 0.7, 1),
          ),
          'elk.spacing.nodeNode': '8',
          'elk.padding': `[top=${DEPTH + 4},left=12,bottom=${folder ? 26 : 8},right=12]`,
        },
        children: list.map((b) => ({
          id: b.id,
          width: b.width + DEPTH,
          height: b.height + DEPTH,
        })),
      })),
    })
    plans.push({ id, plan, buildings })
  }

  const width = Math.max(...plans.map(({ plan }) => plan.width ?? 0), 0)
  const placed = new Map<string, Building>()
  const plates: FloorPlate[] = []
  let floorTop = 0
  let rightmost = 0
  for (const { id, plan, buildings } of plans) {
    const height = plan.height ?? 0
    const bottom = floorTop + height
    const at = (x: number, y: number): [number, number] => [
      NAME_WIDTH + x + (bottom - y) * SHEAR,
      y,
    ]
    const quad = (x: number, y: number, w: number, h: number) =>
      [at(x, y), at(x + w, y), at(x + w, y + h), at(x, y + h)]
        .map((point) => point.map((n) => n.toFixed(1)).join(','))
        .join(' ')

    const byId = new Map(buildings.map((b) => [b.id, b]))
    const districts: District[] = []
    for (const area of plan.children ?? []) {
      const x = area.x ?? 0
      const y = floorTop + (area.y ?? 0)
      const h = area.height ?? 0
      const [labelX] = at(x + 12, y + h)
      districts.push({
        name: area.id.split('|')[1] ?? '',
        points: quad(x, y, area.width ?? 0, h),
        x: labelX,
        y: y + h - 8,
        width: area.width ?? 0,
      })
      const rowHeights = new Map<number, number>()
      for (const { y: top = 0, height: tall = 0 } of area.children ?? []) {
        rowHeights.set(top, Math.max(rowHeights.get(top) ?? 0, tall))
      }
      for (const child of area.children ?? []) {
        const building = byId.get(child.id)
        if (!building) continue
        // 건물은 기울이지 않고, 발이 닿는 바닥 위치만큼 옆으로 민다.
        const top = child.y ?? 0
        const foot = y + top + (rowHeights.get(top) ?? 0)
        const [left] = at(x + (child.x ?? 0), foot)
        placed.set(child.id, {
          ...building,
          x: left,
          y: foot - building.height,
        })
      }
    }
    const [frontLeft] = at(0, bottom)
    plates.push({
      id,
      y: floorTop,
      height,
      top: quad(0, floorTop, width, height),
      edge: `M${frontLeft},${bottom}h${width}v${FLOOR_THICKNESS}h${-width}z`,
      districts,
    })
    rightmost = Math.max(rightmost, NAME_WIDTH + width + height * SHEAR)
    floorTop = bottom + FLOOR_THICKNESS + FLOOR_GAP
  }
  return {
    width: rightmost,
    height: Math.max(floorTop - FLOOR_GAP, 0),
    floors: plates,
    buildings: placed,
  }
}

/** 편집으로 창문 수가 달라진 건물. 자리를 옮기지 않고 창문만 그 안에 다시 맞춘다. */
export function refit(
  building: Building,
  cells: Cell[],
  rows: number,
  hidden: number,
): Building {
  const height = Math.max(building.height, SIGN + ROW + 3)
  const scale = Math.min(1, (height - SIGN - 3) / Math.max(rows * ROW, 1))
  return {
    ...building,
    height,
    hidden,
    cells: cells.map((cell) => ({
      ...cell,
      y: SIGN + (cell.y - SIGN) * scale,
      height: cell.height * scale,
    })),
  }
}
