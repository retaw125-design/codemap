import { memo, useMemo } from 'react'
import type { Edge } from '../analysis/types'
import type { MapLayout } from './layout'
import { routeLinks, type Route } from './routes'

const MAX_LINKS = 400
const MAX_LINK_WIDTH = 5
// 선이 이보다 많으면 흐리게 깔고, 가리킨 카드의 선만 또렷하게 보여준다.
const CROWDED = 40

type Props = {
  layout: MapLayout
  links: Edge[]
  style: 'lit' | 'quiet'
  /** 마우스로 가리킨 건물이나 폴더 카드 */
  hovered: string | null
  /** 고른 코드가 있는 건물이나 폴더 카드. 선이 많을 때만 이곳의 선을 앞세운다. */
  selected: string | null
}

export const Links = memo(function Links(props: Props) {
  const { layout, links, style, hovered, selected } = props
  const routes = useMemo(
    () =>
      routeLinks(layout, links, style === 'lit')
        .sort((a, b) => b.count - a.count)
        .slice(0, MAX_LINKS),
    [layout, links, style],
  )
  const focus = hovered ?? (routes.length > CROWDED ? selected : null)
  const touches = ({ from, to }: Route) => from === focus || to === focus
  const near = focus ? routes.filter(touches) : []
  const rest = near.length ? routes.filter((r) => !touches(r)) : routes
  const plain = near.length ? 'away' : routes.length > CROWDED ? 'crowded' : ''
  return (
    <>
      {rest.map((route) => (
        <Link key={route.key} route={route} className={`${style} ${plain}`} />
      ))}
      {near.map((route) => (
        <Link key={route.key} route={route} className={`${style} focus`} />
      ))}
    </>
  )
})

/** 점은 쓰는 쪽, 화살표는 쓰이는 쪽이다. 많이 쓸수록 굵다. */
function Link({ route, className }: { route: Route; className: string }) {
  const { start, path, arrow, count, confidence } = route
  const width = Math.min(1.6 + Math.log2(count) * 0.5, MAX_LINK_WIDTH)
  return (
    <g className={`link ${confidence} ${className}`}>
      <path className="casing" d={path} strokeWidth={width + 3} />
      <path className="line" d={path} strokeWidth={width} />
      <circle className="tip" cx={start.x} cy={start.y} r="3.5" />
      <path className="tip" d={arrow} />
    </g>
  )
}
