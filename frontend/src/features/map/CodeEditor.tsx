import { useEffect, useRef } from 'react'
import { monaco } from './monaco'

type Props = {
  path: string
  value: string
  litLines: [number, number][]
  /** 바뀔 때마다 그 줄로 이동한다. */
  reveal: { line: number } | null
  onChange: (value: string) => void
  onCursor: (line: number) => void
}

export default function CodeEditor(props: Props) {
  const { path, value, litLines, reveal } = props
  const host = useRef<HTMLDivElement>(null)
  const editor = useRef<monaco.editor.IStandaloneCodeEditor>(null)
  const lit = useRef<monaco.editor.IEditorDecorationsCollection>(null)
  const handlers = useRef(props)
  // 프로그램이 값을 바꾸는 동안에는 사용자의 편집으로 보지 않는다.
  const loading = useRef(false)

  useEffect(() => {
    handlers.current = props
  })

  useEffect(() => {
    const instance = monaco.editor.create(host.current!, {
      model: null,
      theme: 'night',
      automaticLayout: true,
      minimap: { enabled: false },
      fontFamily: 'SF Mono, ui-monospace, Menlo, monospace',
      fontSize: 12.5,
      lineNumbersMinChars: 4,
      scrollBeyondLastLine: false,
      renderLineHighlight: 'line',
      ariaLabel: '코드 편집기. 고친 내용은 지도에만 반영됩니다.',
    })
    editor.current = instance
    lit.current = instance.createDecorationsCollection()
    instance.onDidChangeModelContent(() => {
      if (!loading.current) handlers.current.onChange(instance.getValue())
    })
    instance.onDidChangeCursorPosition((event) => {
      if (event.source === 'mouse' || event.source === 'keyboard') {
        handlers.current.onCursor(event.position.lineNumber)
      }
    })
    return () => {
      instance.dispose()
      for (const model of monaco.editor.getModels()) model.dispose()
    }
  }, [])

  useEffect(() => {
    const uri = monaco.Uri.from({ scheme: 'codemap', path: `/${path}` })
    loading.current = true
    let model = monaco.editor.getModel(uri)
    if (!model) model = monaco.editor.createModel(value, 'python', uri)
    // 줄바꿈 문자만 다른 것은 같은 내용이다.
    else if (model.getValue(monaco.editor.EndOfLinePreference.LF) !== value) {
      model.setValue(value)
    }
    model.setEOL(monaco.editor.EndOfLineSequence.LF)
    if (editor.current?.getModel() !== model) editor.current?.setModel(model)
    loading.current = false
  }, [path, value])

  useEffect(() => {
    lit.current?.set(
      litLines.map(([start, end]) => ({
        range: new monaco.Range(start, 1, end, 1),
        options: {
          isWholeLine: true,
          className: 'line-lit',
          linesDecorationsClassName: 'line-lit-mark',
        },
      })),
    )
  }, [path, litLines])

  useEffect(() => {
    if (!reveal) return
    editor.current?.revealLineNearTop(reveal.line)
    editor.current?.setPosition({ lineNumber: reveal.line, column: 1 })
  }, [path, reveal])

  return <div ref={host} className="size-full" />
}
