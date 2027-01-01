import type { Box, Folder } from './layout'

export type View = { x: number; y: number; k: number }
type Size = { width: number; height: number }

/** 지도 위아래의 단추가 가리는 높이 */
export const EDGE = 56
// 펼친 건물의 함수 이름이 읽히는 최소 배율
const READABLE = 0.95

/** 지도에서 자리가 바뀐 상자를 화면에서는 같은 곳에 붙들어 둔다. */
export function keepInPlace(view: View, before: Box, after: Box): View {
  return {
    k: view.k,
    x: view.x + (before.x - after.x) * view.k,
    y: view.y + (before.y - after.y) * view.k,
  }
}

/** 펼친 폴더가 보일 만큼만 움직인다. 이미 충분히 보이면 그대로 둔다. */
export function revealFolder(view: View, folder: Folder, screen: Size): View {
  const { area } = folder
  if (!area) return view
  const k = Math.max(view.k, READABLE)
  let left = view.x + folder.x * view.k
  let top = view.y + folder.y * view.k

  const needed = Math.min(
    (area.y + area.height - folder.y) * k,
    (screen.height - EDGE * 2) * 0.65,
  )
  top = Math.max(Math.min(top, screen.height - EDGE - needed), EDGE)
  const areaLeft = left + (area.x - folder.x) * k
  if (areaLeft < 16) left += 16 - areaLeft
  return { k, x: left - folder.x * k, y: top - folder.y * k }
}
