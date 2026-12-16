import { actualAge } from '@remake/core'
import type { Occurrence, TracedScene } from '../src/mod/trace'
import { parseAtom } from '../src/mod/codex'
import { expression, terms, type Catalog } from './model'
import type { Prediction } from './scenes'

type Visit = Occurrence & { preview?: boolean; landing?: boolean; referenced?: boolean }
const width = 192
const height = 62
const gap = 36

/** 横坐标只看规则年龄。倒流落点没有年度抽取，单独占位，下一次抽取仍从落点 + 1 开始。 */
export function ageGraph(scene: TracedScene, catalog: Catalog, id: number, all: boolean, outcome?: Prediction['outcomes'][number]) {
    const event = catalog.events.get(id)!
    const refs = new Set<number>()
    for (const rule of [event.include, event.exclude]) {
        if (!rule) continue
        for (const atom of terms(expression(rule))) {
            const { key, value } = parseAtom(atom)!
            if (key === 'EVT') for (const n of [value].flat()) refs.add(n)
        }
    }
    const records: Visit[] = [...(scene.trace ?? [])]
    if (scene.state.life > 0) {
        const entry = scene.state.props.current.age + 1
        records.push({ actual: actualAge(scene.state) + 1, entry, after: entry + (outcome?.changes.AGE ?? 0),
            events: outcome?.chain ?? [], preview: true })
    }

    // 保留同龄的不同经历。没有显式前置时也给出最近两年的上下文。
    const visible = new Set(records.slice(-2).map(r => r.entry))
    for (const r of records) {
        if (all || r.entry !== r.after || r.events.some(n => n === id || refs.has(n))) visible.add(r.entry)
    }
    const visits: Visit[] = []
    for (const r of records) {
        if (!visible.has(r.entry)) continue
        visits.push({ ...r, referenced: r.events.some(n => refs.has(n) && n !== id) })
        if (r.after !== r.entry)
            visits.push({ entry: r.after, after: r.after, actual: r.actual, events: [], preview: r.preview, landing: true })
    }

    const ages = [...new Set(visits.map(v => v.entry))].sort((a, b) => a - b)
    const x = new Map(ages.map((n, i) => [n, width * i + width / 2]))
    let y = 30
    let bottom = y
    const nodes = visits.map((v, i) => {
        const prev = visits[i - 1]
        if (prev && v.entry <= prev.entry) y = bottom + gap
        const h = height * Math.max(v.events.length, 1)
        bottom = Math.max(bottom, y + h)
        return { ...v, x: x.get(v.entry)!, y, h }
    })
    const edges = nodes.slice(1).map((v, i) => {
        const from = nodes[i]!
        const omitted = v.actual - from.actual > 1
        const delta = v.landing ? v.entry - from.entry : 0
        const mid = v.y - gap / 2
        const path = v.y === from.y
            ? 'M' + (from.x + 78) + ' ' + (from.y + height / 2) + ' H' + (v.x - 80)
            : 'M' + from.x + ' ' + (from.y + from.h) + ' V' + mid + ' H' + v.x + ' V' + (v.y - 3)
        return { path, omitted, delta, mid, labelX: (from.x + v.x) / 2 }
    })
    return { nodes, edges, ages, width: width * ages.length, height: bottom + 10 }
}
