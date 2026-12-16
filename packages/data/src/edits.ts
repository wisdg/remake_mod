import baseEvents, { type Event } from '../dist/event'
import baseAges, { type Age, type EventWithWeight } from '../dist/age'

/** @remake/data 的本地改动按字段覆盖上游，null 清除可选字段。层号是构建后从 1 开始的抽取顺序。 */
export interface Placement {
    from: number
    to: number
    layer: number
    weight: number
}
export type Fields = { -readonly [K in Exclude<keyof Event, 'id'>]?: Event[K] | null }
export interface Edit {
    fields?: Fields
    pool?: Placement[]
}
export type Edits = Record<string, Edit>
export type Catalog = { events: Map<number, Event>; ages: Map<number, Age> }
export const original: Catalog = { events: baseEvents, ages: baseAges }

export function placements(ages: ReadonlyMap<number, Age>, id: number) {
    const result: Placement[] = []
    for (const { age, event } of ages.values()) {
        event.forEach((level, i) => {
            for (const [ev, weight] of level) {
                if (ev !== id) continue
                const last = result.at(-1)
                if (last && last.to + 1 === age && last.layer === i + 1 && last.weight === weight) last.to++
                else result.push({ from: age, to: age, layer: i + 1, weight })
            }
        })
    }
    return result
}

/** 不改变源表。同一年龄和层级中的原有位置尽量保留，重复条目分别计算。 */
export function applyEdits(edits: Edits): Catalog {
    if (!Object.keys(edits).length) return original
    const events = new Map(baseEvents)
    const ages = new Map(baseAges)
    const changed = new Set<number>()
    const slots = new Map<number, Map<number, EventWithWeight[]>>()
    for (const [key, { fields, pool }] of Object.entries(edits)) {
        const id = Number(key)
        const record = { ...baseEvents.get(id), ...fields, id }
        for (const field of Object.keys(fields ?? {}) as (keyof Fields)[])
            if (record[field] === null) delete record[field]
        events.set(id, record as Event)
        if (!pool) continue
        changed.add(id)
        for (const row of pool) {
            if (!Number.isInteger(row.from) || !Number.isInteger(row.to) || row.from > row.to ||
                !baseAges.has(row.from) || !baseAges.has(row.to) || !Number.isInteger(row.layer) ||
                row.layer < 1 || row.layer > 64 || !Number.isFinite(row.weight) || row.weight <= 0)
                throw new Error(`事件 #${id} 的年龄、层级或权重无效`)
            for (let age = row.from; age <= row.to; age++) {
                const byLayer = slots.get(age) ?? new Map<number, EventWithWeight[]>()
                const list = byLayer.get(row.layer - 1) ?? []
                list.push([id, row.weight])
                byLayer.set(row.layer - 1, list)
                slots.set(age, byLayer)
            }
        }
    }
    if (!changed.size) return { events, ages }
    for (const [age, source] of baseAges) {
        const pending = slots.get(age) ?? new Map<number, EventWithWeight[]>()
        if (!pending.size && !source.event.some(l => l.some(([id]) => changed.has(id)))) continue
        const count = Math.max(source.event.length, ...[...pending.keys()].map(i => i + 1))
        const event = Array.from({ length: count }, (_, i) => {
            const extra = pending.get(i) ?? []
            const level: EventWithWeight[] = []
            for (const item of source.event[i] ?? []) {
                if (!changed.has(item[0])) level.push(item)
                else {
                    const j = extra.findIndex(([id]) => id === item[0])
                    if (j >= 0) level.push(...extra.splice(j, 1))
                }
            }
            return level.concat(extra)
        })
        ages.set(age, { age, event })
    }
    return { events, ages }
}
