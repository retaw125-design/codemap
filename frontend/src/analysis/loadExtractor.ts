import languageUrl from 'tree-sitter-python/tree-sitter-python.wasm?url'
import runtimeUrl from 'web-tree-sitter/web-tree-sitter.wasm?url'
import query from '../../../shared/queries/python/extract.scm?raw'
import { createExtractor, type Extract } from './extract'

let loading: Promise<Extract> | undefined

/** 처음 편집할 때 한 번만 내려받는다. */
export function loadExtractor(): Promise<Extract> {
  loading ??= createExtractor({
    runtime: runtimeUrl,
    language: languageUrl,
    query,
  }).catch((error: unknown) => {
    loading = undefined
    throw error
  })
  return loading
}
