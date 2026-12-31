import type { ReactNode } from 'react'
import { linkTo } from '../router'

export function Header({ children }: { children?: ReactNode }) {
  return (
    <header className="border-line bg-panel flex h-12 shrink-0 items-center gap-4 border-b px-4">
      <a {...linkTo('/')} className="flex items-center gap-2 font-bold">
        <img src="/icon.svg" alt="" className="size-6" />
        CodeMap
      </a>
      <div className="flex min-w-0 flex-1 items-center gap-3">{children}</div>
      <a {...linkTo('/history')} className="text-soft hover:text-ink">
        풀이 기록
      </a>
    </header>
  )
}
