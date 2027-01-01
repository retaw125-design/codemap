import { fileOf, type Edge } from '../analysis/types'
import { DEPTH, type Box, type MapLayout } from './layout'

type End = Box & { home: string; isCell: boolean }
type Anchor = { x: number; y: number; dx: number; dy: number }

export type Route = {
  key: string
  /** 양 끝이 놓인 건물이나 폴더 카드 */
  from: string
  to: string
  count: number
  confidence: Edge['confidence']
  start: { x: number; y: number }
  path: string
  arrow: string
}

const ARROW = 9

/**
 * 같은 두 자리 사이의 연결은 하나로 합친다. 추정한 연결뿐이면 추정으로 남긴다.
 * precise면 건물 대신 그 안의 함수·클래스 창문을 직접 잇는다.
 */
export function routeLinks(
  layout: MapLayout,
  links: Edge[],
  precise: boolean,
): Route[] {
  const pairs = new Map<
    string,
    { from: End; to: End; count: number; confidence: Edge['confidence'] }
  >()
  for (const edge of links) {
    const from = endOf(layout, edge.from, precise)
    const to = endOf(layout, edge.to, precise)
    if (!from || !to || from.home === to.home) continue
    const key = `${from.id} ${to.id}`
    const known = pairs.get(key)
    pairs.set(key, {
      from,
      to,
      count: (known?.count ?? 0) + 1,
      confidence:
        known?.confidence === 'exact' ? known.confidence : edge.confidence,
    })
  }
  return [...pairs].map(([key, { from, to, count, confidence }]) => ({
    key,
    from: from.home,
    to: to.home,
    count,
    confidence,
    ...draw(from, to),
  }))
}

function endOf(layout: MapLayout, id: string, precise: boolean): End | null {
  const home = layout.homes.get(fileOf(id) ?? id)
  if (!home) return null
  const building = layout.buildings.get(home.id)
  const cell = precise && building?.cells.find((cell) => cell.id === id)
  if (!building || !cell) return { ...home, home: home.id, isCell: false }
  return {
    ...cell,
    x: building.x + cell.x,
    y: building.y + cell.y,
    home: home.id,
    isCell: true,
  }
}

/** 카드와 건물의 가장자리에서 나가 가장자리로 들어온다. 이름 위에서 시작하거나 끝나지 않는다. */
function draw(from: End, to: End) {
  const a = anchor(from, to)
  const b = anchor(to, from)
  const tip = { x: b.x + b.dx * (ARROW - 2), y: b.y + b.dy * (ARROW - 2) }
  const [dx, dy] = [b.x - a.x, b.y - a.y]
  const pull = ({ dx: outX }: Anchor) =>
    outX
      ? Math.min(Math.max(Math.abs(dx) * 0.5, Math.abs(dy) * 0.2, 24), 110)
      : Math.min(Math.abs(dy) * 0.5, 110)
  const wing = ARROW / 2
  const [backX, backY] = [b.x + b.dx * ARROW, b.y + b.dy * ARROW]
  return {
    start: { x: a.x, y: a.y },
    path: `M${a.x},${a.y}C${a.x + a.dx * pull(a)},${a.y + a.dy * pull(a)} ${tip.x + b.dx * pull(b)},${tip.y + b.dy * pull(b)} ${tip.x},${tip.y}`,
    arrow: `M${b.x},${b.y}L${backX + b.dy * wing},${backY + b.dx * wing}L${backX - b.dy * wing},${backY - b.dx * wing}z`,
  }
}

function anchor(box: End, other: End): Anchor {
  const center = { x: box.x + box.width / 2, y: box.y + box.height / 2 }
  const goal = { x: other.x + other.width / 2, y: other.y + other.height / 2 }
  const apart = Math.max(
    other.y - box.y - box.height,
    box.y - other.y - other.height,
  )
  // 같은 세로줄에서 멀리 떨어져 있으면 사이의 카드를 뚫지 않고 옆으로 돌아간다.
  const around = apart > box.height && Math.abs(goal.x - center.x) < 40
  if (box.isCell || apart < DEPTH * 2 || around) {
    const right = around || goal.x >= center.x
    const edge = box.isCell ? 0 : DEPTH
    return {
      x: right ? box.x + box.width + edge : box.x,
      y: center.y,
      dx: right ? 1 : -1,
      dy: 0,
    }
  }
  const down = goal.y > center.y
  return {
    x: Math.min(Math.max(goal.x, box.x + 16), box.x + box.width - 16),
    y: down ? box.y + box.height : box.y - DEPTH,
    dx: 0,
    dy: down ? 1 : -1,
  }
}
