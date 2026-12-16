import { original, placements, update, type Edits } from './model'

/** 只供中考示例试改。保留 15、16 岁入口，已有年龄池或准入修改时不代为合并。 */
export function examTrial(edits: Edits) {
    const id = 10258
    const event = original.events.get(id)
    if (!event?.include || edits[id]?.pool || edits[id]?.fields?.include !== undefined) return
    const pool = placements(original.ages, id)
    const existing = pool.find(p => p.from === 15)
    if (!existing || pool.some(r => r.from <= 14 && r.to >= 14)) return
    const early = 'EVT?[10940]&EVT![10939,10943,10944,10945,10946,10259]'
    return update(edits, id, {
        fields: { include: '(' + event.include + ')&((AGE!=14)|(' + early + '))' },
        pool: [{ from: 14, to: 14, layer: 3, weight: existing.weight }, ...pool],
    })
}
