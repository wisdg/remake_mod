import { describe, expect, test } from 'bun:test'
import { applyEdits, original, placements, type Edits } from './edits'

describe('事件覆盖', () => {
    test('没有改动时直接使用原始数据', () => {
        expect(applyEdits({})).toBe(original)
    })
    test('全量拆分再重组保留年龄层序、候选顺序、权重与重复位置', () => {
        const edits: Edits = {}
        for (const id of original.events.keys()) edits[id] = { pool: placements(original.ages, id) }
        expect(applyEdits(edits).ages).toEqual(original.ages)
    }, 30_000)
    test('清除字段和移除投放不会改写源表', () => {
        const id = 10268
        const source = original.events.get(id)!
        const pool = placements(original.ages, id)
        expect(source.exclude).toBeTruthy()
        expect(pool.length).toBeGreaterThan(0)
        const draft = applyEdits({ [id]: { fields: { exclude: null }, pool: [] } })
        expect(draft.events.get(id)?.exclude).toBeUndefined()
        expect(draft.events.get(id)?.event).toBe(source.event)
        expect(placements(draft.ages, id)).toEqual([])
        expect(original.events.get(id)?.exclude).toBeTruthy()
        expect(placements(original.ages, id)).toEqual(pool)
    })
    test('新条目追加在同层末尾，重复投放保留各自权重', () => {
        const row = { from: 14, to: 14, layer: 1, weight: 3 }
        const { ages } = applyEdits({ 500001: {
            fields: { event: '试验', grade: 1 },
            pool: [row, { ...row, weight: 5 }],
        } })
        const level = original.ages.get(14)!.event[0]!
        expect(ages.get(14)!.event[0]).toEqual([...level, [500001, 3], [500001, 5]])
        expect(ages.get(15)).toBe(original.ages.get(15))
    })
})
