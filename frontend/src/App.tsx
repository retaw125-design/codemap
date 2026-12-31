import { lazy, Suspense } from 'react'
import { History } from './features/history/History'
import { Home } from './features/home/Home'
import { linkTo, usePath } from './router'
import { Header } from './ui/Header'

const MapPage = lazy(() => import('./features/map/MapPage'))

function App() {
  const path = usePath()
  const map = /^\/map\/(\d+)$/.exec(path)

  if (path === '/') return <Home />
  if (path === '/history') return <History />
  if (map) {
    return (
      <Suspense
        fallback={<p className="text-soft p-6">지도 도구를 여는 중입니다…</p>}
      >
        <MapPage key={map[1]} analysisId={Number(map[1])} />
      </Suspense>
    )
  }
  return (
    <>
      <Header />
      <main className="mx-auto max-w-2xl px-6 py-16">
        <h1 className="text-2xl font-bold">없는 주소입니다</h1>
        <p className="text-soft mt-2">
          <a {...linkTo('/')} className="text-lamp underline">
            첫 화면
          </a>
          에서 저장소를 골라 주세요.
        </p>
      </main>
    </>
  )
}

export default App
