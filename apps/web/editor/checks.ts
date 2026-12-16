import { inspectYear } from '@remake/core'
import type { TracedScene } from '../src/mod/trace'
import { describeDifference, replay } from './replay'
import type { Catalog } from './model'

export type Example = { name: string; scene: TracedScene; id: number; possible: boolean; path?: boolean }
export type Report = { state: '通过' | '未通过' | '待复核'; text: string }

export function verify({ scene, id, possible, path }: Example, catalog: Catalog): Report {
    if (!catalog.events.has(id)) return { state: '未通过', text: '事件不存在' }
    try {
        const route = path && replay(scene, catalog)
        if (route && route.kind === 'unknown') return { state: '待复核', text: route.reason }
        if (route && route.kind === 'blocked') return { state: '未通过', text: describeDifference(route.stop) }
        const result = inspectYear(route ? route.scene : scene)(id, catalog)
        if (result.empty) return { state: '未通过', text: '存在无候选的路径' }
        const p = result.main + result.viaBranch
        // 抽样未遇到的路径也可能存在。只用实际出现的路径证明有机会。
        if (!result.exact && !p) return { state: '待复核', text: '抽样未命中' }
        return {
            state: (p > 0) === possible ? '通过' : '未通过',
            text: (result.exact ? '' : '约 ') + (p * 100).toFixed(2) + '%'
                + (route && route.first ? ' · ' + describeDifference(route.first) : ''),
        }
    } catch (err) { return { state: '待复核', text: (err as Error).message } }
}

const key = 'remake:editor-examples:1'
export function readExamples(): Example[] {
    try {
        return JSON.parse(localStorage.getItem(key) ?? '[]', revive)
    } catch { return [] }
}

export function saveExamples(list: Example[]) {
    localStorage.setItem(key, JSON.stringify(list, (_, v) =>
        v instanceof Set ? { set: [...v] } : v instanceof Map ? { map: [...v] } : v))
}

export function revive(_: string, v: unknown) {
    if (v && typeof v === 'object') {
        if ('set' in v && Array.isArray(v.set)) return new Set(v.set)
        if ('map' in v && Array.isArray(v.map)) return new Map(v.map)
    }
    return v
}
