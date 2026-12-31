import {
  Language,
  Parser,
  Query,
  type Node,
  type QueryCapture,
} from 'web-tree-sitter'
import type { Definition, FileFacts } from './types'

// backend/app/infrastructure/parsing/python.py와 같은 일을 한다.
// 무엇을 뽑을지는 shared/queries의 쿼리가 정한다.

const CALLEE = /^(super\(\)\.)?[\p{L}\p{N}_]+(\.[\p{L}\p{N}_]+)*$/u
const DEFINITION_TYPES = ['class_definition', 'function_definition']

export type Extract = (source: string) => FileFacts | null

export type ParserFiles = {
  runtime: string
  /** 파이썬 문법 wasm의 주소 또는 내용 */
  language: string | Uint8Array
  query: string
}

export async function createExtractor(files: ParserFiles): Promise<Extract> {
  await Parser.init({ locateFile: () => files.runtime })
  const language = await Language.load(files.language)
  const parser = new Parser()
  parser.setLanguage(language)
  const query = new Query(language, files.query)

  /** 문법 오류가 있으면 null */
  return (source) => {
    const tree = parser.parse(source)
    if (!tree) return null
    try {
      return tree.rootNode.hasError ? null : read(tree.rootNode, query)
    } finally {
      tree.delete()
    }
  }
}

function read(root: Node, query: Query): FileFacts {
  const matches = query.matches(root).map(({ captures }) => {
    const found: Record<string, Node | undefined> = {}
    for (const { name, node } of captures as QueryCapture[])
      found[name] ??= node
    return found
  })

  const nodes = new Map<number, Node>()
  for (const match of matches) {
    const node = match['def.class'] ?? match['def.function']
    if (node) nodes.set(node.id, node)
  }
  const definitions = new Map<number, Definition>()
  for (const node of nodes.values()) definitions.set(node.id, define(node))

  const facts: FileFacts = {
    definitions: [],
    imports: [],
    calls: [],
    variables: [],
    text: ownText(root, true),
  }
  for (const match of matches) {
    const alias = match['import.alias']
    if (match['base.class']) {
      definitions
        .get(match['base.class'].id)
        ?.bases.push(textOf(match['base.name']!))
    } else if (match['decorator.target']) {
      definitions
        .get(match['decorator.target'].id)
        ?.decorators.push(textOf(match['decorator.name']!))
    } else if (match['import.module']) {
      facts.imports.push({
        module: textOf(match['import.module']),
        name: null,
        alias: alias ? textOf(alias) : null,
      })
    } else if (match['import.from']) {
      facts.imports.push({
        module: textOf(match['import.from']),
        name: match['import.wildcard'] ? '*' : textOf(match['import.name']!),
        alias: alias ? textOf(alias) : null,
      })
    } else if (match['call.callee']) {
      const callee = textOf(match['call.callee'])
      if (CALLEE.test(callee)) {
        facts.calls.push({ scope: scopeOf(match['call.callee']), callee })
      }
    } else if (match['var.name']) {
      const type = match['var.type']
      const source = match['var.alias']
      facts.variables.push({
        scope: scopeOf(match['var.name']),
        name: textOf(match['var.name']),
        type: type ? textOf(type) : null,
        alias: source ? textOf(source) : null,
      })
    }
  }

  // 같은 이름이 여러 번 정의되면 파이썬처럼 마지막 것이 남는다.
  const byName = new Map<string, Definition>()
  const ordered = [...definitions.values()].sort((a, b) => a.start - b.start)
  for (const definition of ordered) byName.set(definition.name, definition)
  facts.definitions = [...byName.values()].sort((a, b) => a.start - b.start)
  return facts
}

function define(node: Node): Definition {
  const parent = enclosing(node)
  const outer =
    node.parent?.type === 'decorated_definition' ? node.parent : node
  return {
    name: qualified(node),
    kind:
      node.type === 'class_definition'
        ? 'class'
        : parent?.type === 'class_definition'
          ? 'method'
          : 'function',
    start: outer.startPosition.row + 1,
    end: node.endPosition.row + 1,
    bases: [],
    decorators: [],
    text: ownText(outer, false),
  }
}

/** 안쪽 정의(와 원하면 import)를 뺀 코드. 빈 줄과 줄 끝 공백은 차이로 보지 않는다. */
function ownText(node: Node, skipImports: boolean): string {
  const own = node.type === 'decorated_definition' ? node.lastChild : node
  const skipped: [number, number][] = []
  const visit = (current: Node) => {
    for (const child of current.children) {
      if (
        child.id !== own?.id &&
        (DEFINITION_TYPES.includes(child.type) ||
          child.type === 'decorated_definition' ||
          child.type === 'comment' ||
          (skipImports && child.type.startsWith('import_')))
      ) {
        skipped.push([
          child.startIndex - node.startIndex,
          child.endIndex - node.startIndex,
        ])
      } else if (child.childCount) {
        visit(child)
      }
    }
  }
  visit(node)
  let text = ''
  let position = 0
  for (const [start, end] of skipped) {
    text += node.text.slice(position, start)
    position = end
  }
  text += node.text.slice(position)
  return text
    .split('\n')
    .map((line) => line.trimEnd())
    .filter(Boolean)
    .join('\n')
}

function textOf(node: Node): string {
  return node.text.replace(/\s/g, '')
}

function enclosing(node: Node): Node | null {
  let parent = node.parent
  while (parent && !DEFINITION_TYPES.includes(parent.type)) {
    parent = parent.parent
  }
  return parent
}

function qualified(node: Node): string {
  const names: string[] = []
  for (let current: Node | null = node; current; current = enclosing(current)) {
    const name = current.childForFieldName('name')
    if (name) names.unshift(textOf(name))
  }
  return names.join('.')
}

function scopeOf(node: Node): string {
  const owner = enclosing(node)
  return owner ? qualified(owner) : ''
}
