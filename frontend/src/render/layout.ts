import type { Graph, GraphNode } from '../analysis/types'
import { EXTERNAL, fileOf } from '../analysis/types'
import { FLOORS, type Floor } from '../ui/labels'

// 지도 좌표: 화면과 같은 방향이고, 바닥의 뒤쪽일수록 오른쪽으로 밀려 비스듬해 보인다.
// 전체 보기에서도 글자가 읽히도록 폴더는 카드로 접어 두고, 연 폴더 하나만 카드 바로 아래에 파일 건물로 펼친다.
// 카드의 자리는 펼쳐도 바뀌지 않는다. 아래 줄만 펼친 높이만큼 내려간다.

export const DEPTH = 7 // 건물 옆면과 지붕의 깊이
export const ROW = 15 // 창문 한 줄의 높이
export const SIGN = 22 // 파일 이름이 들어가는 간판 높이
export const NAME_WIDTH = 124 // 층 이름이 들어가는 왼쪽 여백
export const OPEN_TITLE = 30 // 펼친 폴더의 이름이 들어가는 높이
const WALL_WIDTH = 156
const BOOK_HEIGHT = 24
const MAX_ROWS = 12
const CARD_WIDTH = 188
const CARD_HEIGHT = 44
const CARD_GAP = 26 // 카드 사이로 연결선의 점과 화살표가 지나갈 틈
const GAP = 14
const PAD = 12
const FLOOR_GAP = 16
const FLOOR_THICKNESS = 6
const SLANT = 20
// 한 층의 카드가 이보다 많으면 깊은 폴더부터 상위 폴더에 합친다.
const MAX_FOLDERS = 6
// 파일이 이 정도로 적으면 접지 않아도 읽힌다.
const FEW_FILES = 12

/** 벽에 난 창문 하나: 함수·클래스·메서드 */
export type Cell = {
  id: string
  shape: 'pill' | 'door' | 'table' | 'box' | 'room'
  x: number
  y: number
  width: number
  height: number
}

export type Box = {
  id: string
  x: number
  y: number
  width: number
  height: number
}

export type Building = Box & { floor: Floor; cells: Cell[]; hidden: number }

/** 폴더 카드. 열려 있으면 area에 건물들이 선다. 접을 수 없는 폴더는 카드 없이 area만 그린다. */
export type Folder = Box & {
  floor: Floor
  path: string
  files: string[]
  open: boolean
  foldable: boolean
  area: Box | null
}

export type FloorPlate = {
  id: Floor
  y: number
  height: number
  top: string
  edge: string
}

export type MapLayout = {
  width: number
  height: number
  floors: FloorPlate[]
  folders: Folder[]
  buildings: Map<string, Building>
  /** 파일(라이브러리)이 지금 지도에서 보이는 자리: 펼쳤으면 건물, 접었으면 폴더 카드 */
  homes: Map<string, Box>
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

/** 파일을 폴더별로 묶는다. 폴더가 너무 많으면 깊고 작은 것부터 상위 폴더에 합친다. */
export function groupFolders(files: string[]): Map<string, string[]> {
  const groups = new Map<string, string[]>()
  const add = (folder: string, list: string[]) =>
    groups.set(folder, [...(groups.get(folder) ?? []), ...list])
  const parent = (path: string) =>
    path.slice(0, Math.max(path.lastIndexOf('/'), 0))
  const depth = (path: string) => path.split('/').length

  const byFolder = new Map<string, string[]>()
  for (const file of files) {
    const folder = parent(file)
    const list = byFolder.get(folder)
    if (list) list.push(file)
    else byFolder.set(folder, [file])
  }
  for (const [folder, list] of byFolder) add(folder, list)

  while (groups.size > MAX_FOLDERS) {
    const [folder, list] = [...groups].sort(
      (a, b) => depth(b[0]) - depth(a[0]) || a[1].length - b[1].length,
    )[0]!
    if (!folder.includes('/')) break
    groups.delete(folder)
    add(parent(folder), list)
  }
  return new Map([...groups].sort(([a], [b]) => a.localeCompare(b)))
}

export function layoutMap(
  graph: Graph,
  openId: string | null,
  columns: number,
): MapLayout {
  const members = membersByFile(graph)
  const filesByFloor = new Map<Floor, string[]>()
  for (const node of graph.nodes) {
    if (node.kind !== 'external' && node.kind !== 'module') continue
    const floor: Floor = node.kind === 'external' ? 'external' : node.layer
    const list = filesByFloor.get(floor)
    if (list) list.push(node.id)
    else filesByFloor.set(floor, [node.id])
  }
  const count = graph.nodes.filter((node) => node.kind === 'module').length
  const left = NAME_WIDTH + PAD + SLANT

  const floors: FloorPlate[] = []
  const folders: Folder[] = []
  const buildings = new Map<string, Building>()
  const homes = new Map<string, Box>()
  const cardsWidth = columns * (CARD_WIDTH + CARD_GAP) - CARD_GAP + DEPTH
  let floorTop = 0
  let rightmost = 0

  for (const { id: floor } of FLOORS) {
    const files = filesByFloor.get(floor)
    if (!files) continue
    const groups =
      floor === 'external' ? new Map([['', files]]) : groupFolders(files)
    // 작은 저장소는 처음부터 모두 펼쳐 둔다. 라이브러리만은 늘 접을 수 있다.
    const foldable = floor === 'external' || count > FEW_FILES
    let y = floorTop + PAD
    let width = cardsWidth

    const stand = (folder: string, files: string[]): Box => {
      const list = files.map((id) => build(id, floor, members))
      // 파일이 많은 폴더는 옆으로도 넓혀 한쪽으로만 길어지지 않게 한다.
      const inner = Math.max(
        cardsWidth - PAD * 2,
        Math.sqrt(list.length * 1.3) * (WALL_WIDTH + GAP + DEPTH),
      )
      const top = y
      y += OPEN_TITLE + DEPTH
      for (const row of intoRows(list, inner)) {
        const tall = Math.max(...row.map((b) => b.height))
        let x = left + PAD
        for (const building of row) {
          const at = { ...building, x, y: y + tall - building.height }
          buildings.set(at.id, at)
          homes.set(at.id, at)
          x += building.width + DEPTH + GAP
        }
        y += tall + GAP + DEPTH
      }
      const area = {
        id: folder,
        x: left,
        y: top,
        width: inner + PAD * 2,
        height: y - top - DEPTH,
      }
      width = Math.max(width, area.width)
      y += PAD - DEPTH
      return area
    }

    const all = [...groups].map(([path, files]) => {
      const id = `${floor}|${path}`
      return { id, floor, path, files, foldable, open: id === openId }
    })
    if (!foldable) {
      for (const group of all) {
        const area = stand(group.id, group.files)
        folders.push({ ...group, ...area, open: true, area })
      }
    }
    for (let i = 0; foldable && i < all.length; i += columns) {
      const row = all.slice(i, i + columns).map((group, column): Folder => ({
        ...group,
        x: left + column * (CARD_WIDTH + CARD_GAP),
        y: y + DEPTH,
        width: CARD_WIDTH,
        height: CARD_HEIGHT,
        area: null,
      }))
      y += CARD_HEIGHT + CARD_GAP
      for (const card of row) {
        folders.push(card)
        if (card.open) card.area = stand(card.id, card.files)
        else for (const file of card.files) homes.set(file, card)
      }
    }

    const bottom = Math.max(
      y - (foldable ? CARD_GAP : GAP) + DEPTH + PAD,
      floorTop + CARD_HEIGHT,
    )
    const plate = SLANT + width + PAD * 2
    const back = NAME_WIDTH + SLANT
    floors.push({
      id: floor,
      y: floorTop,
      height: bottom - floorTop,
      top: `${back},${floorTop} ${back + plate},${floorTop} ${NAME_WIDTH + plate},${bottom} ${NAME_WIDTH},${bottom}`,
      edge: `M${NAME_WIDTH},${bottom}h${plate}v${FLOOR_THICKNESS}h${-plate}z`,
    })
    rightmost = Math.max(rightmost, back + plate)
    floorTop = bottom + FLOOR_THICKNESS + FLOOR_GAP
  }
  return {
    width: rightmost,
    height: Math.max(floorTop - FLOOR_GAP, 0),
    floors,
    folders,
    buildings,
    homes,
  }
}

function build(
  id: string,
  floor: Floor,
  members: Map<string, GraphNode[]>,
): Building {
  if (!fileOf(id)) {
    const width = 30 + id.slice(EXTERNAL.length).length * 7.4
    return {
      id,
      floor,
      x: 0,
      y: 0,
      width,
      height: BOOK_HEIGHT,
      cells: [],
      hidden: 0,
    }
  }
  const { cells, rows, hidden } = arrange(members.get(id) ?? [])
  const height = SIGN + rows * ROW + (rows ? 3 : 0) + (hidden ? ROW : 0)
  return { id, floor, x: 0, y: 0, width: WALL_WIDTH, height, cells, hidden }
}

function intoRows(buildings: Building[], width: number): Building[][] {
  const rows: Building[][] = []
  let used = Infinity
  for (const building of buildings) {
    const needed = building.width + DEPTH + GAP
    if (used + needed - GAP > width) {
      rows.push([])
      used = 0
    }
    rows.at(-1)!.push(building)
    used += needed
  }
  return rows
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
