// 파이썬 편집에 필요한 것만 불러온다. 전체를 불러오면 언어 80여 개가 딸려 온다.
import EditorWorker from 'monaco-editor/editor/editor.worker.js?worker'
import * as monaco from 'monaco-editor/editor.js'
import 'monaco-editor/features/bracketMatching/register.js'
import 'monaco-editor/features/clipboard/register.js'
import 'monaco-editor/features/codicon/register.js'
import 'monaco-editor/features/comment/register.js'
import 'monaco-editor/features/find/register.js'
import 'monaco-editor/features/folding/register.js'
import 'monaco-editor/features/indentation/register.js'
import 'monaco-editor/features/linesOperations/register.js'
import 'monaco-editor/languages/definitions/python/register.js'

self.MonacoEnvironment = { getWorker: () => new EditorWorker() }

monaco.editor.defineTheme('night', {
  base: 'vs-dark',
  inherit: true,
  rules: [
    { token: 'comment', foreground: '8094a3' },
    { token: 'keyword', foreground: '9db4ec' },
    { token: 'string', foreground: 'a5cf9f' },
    { token: 'number', foreground: 'd9b3d6' },
  ],
  colors: {
    'editor.background': '#11171d',
    'editor.foreground': '#e9eef1',
    'editorLineNumber.foreground': '#6d7f8c',
    'editorLineNumber.activeForeground': '#e9eef1',
    'editor.lineHighlightBackground': '#182028',
    'editorWidget.background': '#222c36',
  },
})

export { monaco }
