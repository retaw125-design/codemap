import {
  EXTERNAL,
  type Confidence,
  type Edge,
  type EdgeKind,
  type FileFacts,
  type Graph,
  type Import,
  type Variable,
} from './types'

// backend/app/domain/analysis/link.py와 같은 규칙이다. 한쪽을 바꾸면 양쪽을 함께 고치고
// shared/fixtures로 결과가 같은지 확인한다. 저장소 전체 색인은 서버가 만든 것을 쓴다.

const INIT = '__init__.py'

type Resolved = { target: string; confidence: Confidence }

const dirname = (path: string) =>
  path.slice(0, Math.max(path.lastIndexOf('/'), 0))
const basename = (path: string) => path.slice(path.lastIndexOf('/') + 1)
const join = (...parts: string[]) => parts.filter(Boolean).join('/')
const parentOf = (name: string) =>
  name.slice(0, Math.max(name.lastIndexOf('.'), 0))

export class Index {
  readonly files: Set<string>
  /** 파일 → 정의된 전체 이름들 */
  readonly symbols = new Map<string, Set<string>>()
  /** 클래스 ID → 부모 클래스 ID들 */
  readonly bases = new Map<string, string[]>()
  readonly reexports: Record<string, Record<string, string>>
  private readonly stdlib: Set<string>
  private readonly dirs = new Set([''])
  private readonly roots: string[]

  constructor(graph: Graph, stdlib: Set<string>) {
    this.stdlib = stdlib
    this.files = new Set(graph.module_index.files)
    this.reexports = { ...graph.module_index.reexports }
    for (const node of graph.nodes) {
      const [path, name] = node.id.split('::')
      if (node.kind === 'external' || !path || !name) continue
      const names = this.symbols.get(path) ?? new Set()
      this.symbols.set(path, names.add(name))
    }
    for (const edge of graph.edges) {
      if (edge.kind !== 'inherit') continue
      this.bases.set(edge.from, [...(this.bases.get(edge.from) ?? []), edge.to])
    }
    for (const path of this.files) {
      for (let dir = dirname(path); dir; dir = dirname(dir)) this.dirs.add(dir)
    }
    const roots = [...this.dirs]
      .filter((d) => d && this.isPackage(d) && !this.isPackage(dirname(d)))
      .map(dirname)
    this.roots = [...new Set(roots)].sort(
      (a, b) => a.length - b.length || (a < b ? -1 : 1),
    )
  }

  private isPackage(directory: string) {
    return this.files.has(join(directory, INIT))
  }

  locate(directory: string, parts: string[]): string | null {
    const base = join(directory, ...parts)
    if (parts.length && this.files.has(`${base}.py`)) return `${base}.py`
    if (this.isPackage(base)) return join(base, INIT)
    return base && this.dirs.has(base) ? `${base}/` : null
  }

  module(dotted: string, importer: string): string {
    let directory = dirname(importer)
    const name = dotted.replace(/^\.+/, '')
    const parts = name ? name.split('.') : []
    const level = dotted.length - name.length
    if (level) {
      for (let i = 1; i < level; i++) directory = dirname(directory)
      return this.locate(directory, parts) ?? EXTERNAL + dotted
    }
    const first = parts[0] ?? ''
    if (!this.stdlib.has(first)) {
      const candidates: string[] = []
      for (;;) {
        if (!this.isPackage(directory)) candidates.push(directory)
        if (!directory) break
        directory = dirname(directory)
      }
      for (const root of [...candidates, ...this.roots]) {
        const found = this.locate(root, parts)
        if (found) return found
      }
    }
    return EXTERNAL + first
  }

  exported(target: string, name: string): string | null {
    if (target.endsWith('/')) return this.locate(target.slice(0, -1), [name])
    if (this.symbols.get(target)?.has(name)) return `${target}::${name}`
    const names = this.reexports[target]
    if (names && Object.hasOwn(names, name)) return names[name] ?? null
    if (basename(target) === INIT) return this.locate(dirname(target), [name])
    return null
  }

  member(classId: string, name: string): Resolved | null {
    const queue = [classId]
    const seen = new Set(queue)
    for (let current = queue.shift(); current; current = queue.shift()) {
      const [path, qualified] = current.split('::')
      if (!path || !qualified || current.startsWith(EXTERNAL)) continue
      if (this.symbols.get(path)?.has(`${qualified}.${name}`)) {
        return {
          target: `${current}.${name}`,
          confidence: current === classId ? 'exact' : 'inferred',
        }
      }
      for (const base of this.bases.get(current) ?? []) {
        if (!seen.has(base)) {
          seen.add(base)
          queue.push(base)
        }
      }
    }
    return null
  }

  importTarget(item: Import, path: string): string {
    const module = this.module(item.module, path)
    if (!item.name || item.name === '*' || module.startsWith(EXTERNAL)) {
      return module
    }
    return this.exported(module, item.name) ?? module
  }

  bindings(path: string, imports: Import[]): Map<string, string> {
    const names = new Map<string, string>()
    for (const item of imports) {
      const target = this.importTarget(item, path)
      if (item.name !== '*') {
        names.set(item.alias ?? item.name ?? item.module, target)
      } else if (!target.startsWith(EXTERNAL) && !target.endsWith('/')) {
        for (const [name, id] of Object.entries(this.reexports[target] ?? {})) {
          names.set(name, id)
        }
        for (const symbol of this.symbols.get(target) ?? []) {
          if (!symbol.includes('.') && !symbol.startsWith('_')) {
            names.set(symbol, `${target}::${symbol}`)
          }
        }
      }
    }
    return names
  }

  /** 편집된 파일의 이름 정보를 바꿔 넣는다. */
  replace(path: string, facts: FileFacts) {
    const symbols = new Set(facts.definitions.map((d) => d.name))
    this.symbols.set(path, symbols)
    this.reexports[path] = Object.fromEntries(
      [...this.bindings(path, facts.imports)].filter(
        ([name, target]) =>
          !name.includes('.') &&
          !target.startsWith(EXTERNAL) &&
          !symbols.has(name),
      ),
    )
    for (const id of [...this.bases.keys()]) {
      if (id.startsWith(`${path}::`)) this.bases.delete(id)
    }
    const { bases } = new FileScope(path, facts, this)
    for (const [id, parents] of bases) this.bases.set(id, parents)
  }
}

class FileScope {
  readonly bases = new Map<string, string[]>()
  private readonly path: string
  private readonly index: Index
  private readonly symbols: Set<string>
  private readonly bindings: Map<string, string>
  private readonly classes: Set<string>
  private readonly types = new Map<string, string>()

  constructor(path: string, facts: FileFacts, index: Index) {
    this.path = path
    this.index = index
    this.symbols = index.symbols.get(path) ?? new Set()
    this.bindings = index.bindings(path, facts.imports)
    const classes = facts.definitions.filter((d) => d.kind === 'class')
    this.classes = new Set(classes.map((d) => d.name))

    const remember = (variable: Variable, type: string) => {
      const key = this.typeKey(variable.scope, variable.name)
      if (!this.types.has(key)) this.types.set(key, type)
    }
    for (const variable of facts.variables) {
      if (variable.type) remember(variable, variable.type)
    }
    for (const variable of facts.variables) {
      if (!variable.alias) continue
      const source = this.types.get(`${variable.scope}|${variable.alias}`)
      if (source) remember(variable, source)
    }

    for (const definition of classes) {
      this.bases.set(
        `${path}::${definition.name}`,
        definition.bases.flatMap(
          (base) => this.resolve(base, parentOf(definition.name))?.target ?? [],
        ),
      )
    }
  }

  /** self.x는 메서드가 아니라 클래스의 것이다. */
  private typeKey(scope: string, name: string) {
    const owner = name.startsWith('self.')
      ? (this.enclosingClass(scope) ?? scope)
      : scope
    return `${owner}|${name}`
  }

  private enclosingClass(scope: string): string | null {
    for (let name = scope; name; name = parentOf(name)) {
      if (this.classes.has(name)) return name
    }
    return null
  }

  resolve(dotted: string, scope: string): Resolved | null {
    const parts = dotted.split('.')
    const first = parts[0] ?? ''
    const second = parts[1]
    const ownClass = this.enclosingClass(scope)

    if (first === 'super()') {
      const bases = this.index.bases.get(`${this.path}::${ownClass}`) ?? []
      for (const base of bases) {
        const found = second && this.index.member(base, second)
        if (found) return { target: found.target, confidence: 'inferred' }
      }
      return null
    }

    if ((first === 'self' || first === 'cls') && ownClass) {
      if (!second) return null
      const found = this.index.member(`${this.path}::${ownClass}`, second)
      if (found) return found
      if (parts.length === 2) return null
      return this.viaType(ownClass, `self.${second}`, parts.slice(2))
    }

    for (let current = scope; current; current = parentOf(current)) {
      if (this.classes.has(current) && current !== scope) continue
      if (this.symbols.has(`${current}.${first}`)) {
        return this.walk(`${this.path}::${current}.${first}`, parts.slice(1))
      }
      if (this.types.has(`${current}|${first}`)) {
        return this.viaType(current, first, parts.slice(1))
      }
    }
    if (this.symbols.has(first)) {
      return this.walk(`${this.path}::${first}`, parts.slice(1))
    }
    if (this.types.has(`|${first}`) && !this.bindings.has(first)) {
      return this.viaType('', first, parts.slice(1))
    }
    for (let size = parts.length; size > 0; size--) {
      const target = this.bindings.get(parts.slice(0, size).join('.'))
      if (target) return this.walk(target, parts.slice(size))
    }
    return null
  }

  private viaType(
    owner: string,
    name: string,
    rest: string[],
  ): Resolved | null {
    const type = this.types.get(`${owner}|${name}`)
    const next = rest[0]
    if (!type || !next || type.split('.')[0] === name) return null
    const resolved = this.resolve(type, owner)
    if (!resolved?.target.includes('::')) return null
    if (resolved.target.startsWith(EXTERNAL)) return null
    const found = this.index.member(resolved.target, next)
    return found && { target: found.target, confidence: 'inferred' }
  }

  private walk(start: string, parts: string[]): Resolved | null {
    let target = start
    for (const part of parts) {
      if (target.startsWith(EXTERNAL)) break
      if (target.includes('::')) {
        return (
          this.index.member(target, part) ?? { target, confidence: 'inferred' }
        )
      }
      const following = this.index.exported(target, part)
      if (!following) {
        return target.endsWith('/') ? null : { target, confidence: 'inferred' }
      }
      target = following
    }
    return target.endsWith('/') ? null : { target, confidence: 'exact' }
  }
}

export function linkFile(path: string, facts: FileFacts, index: Index): Edge[] {
  const scope = new FileScope(path, facts, index)
  const edges = new Map<string, Edge>()
  const add = (
    from: string,
    to: string,
    kind: EdgeKind,
    confidence: Confidence,
  ) => {
    if (from === to || to.endsWith('/')) return
    const key = `${from}|${to}|${kind}`
    if (edges.get(key)?.confidence !== 'exact') {
      edges.set(key, { from, to, kind, confidence })
    }
  }
  for (const item of facts.imports) {
    add(path, index.importTarget(item, path), 'import', 'exact')
  }
  for (const [id, bases] of scope.bases) {
    for (const base of bases) add(id, base, 'inherit', 'exact')
  }
  for (const call of facts.calls) {
    const found = scope.resolve(call.callee, call.scope)
    const from = call.scope ? `${path}::${call.scope}` : path
    if (found) add(from, found.target, 'call', found.confidence)
  }
  return [...edges.values()]
}
