import { describe, expect, test } from 'vitest'
import { foresee, inspectYear, next, start } from '@remake/core'
import saved from '../../../packages/data/event-edits.json'
import { addExclusion, audit } from './audit'
import { verify } from './checks'
import { encode, expression, original, placements, update, validate, type Edits } from './model'
import { sample } from './scenes'

describe('编辑事件', () => {
    test('仓库中的事件改动通过和工坊保存时相同的检查', () => {
        validate(saved as Edits)
    })
    test('原版每条条件经组合编辑器重新编码后，判断树不变', () => {
        const rules = new Set<string>()
        const edits: Edits = {}
        for (const e of original.events.values()) {
            edits[e.id] = { fields: { event: e.event } }
            for (const text of [e.include, e.exclude, ...(e.branch ?? []).map(b => b.condition)])
                if (text) rules.add(text)
        }
        validate(edits)
        for (const text of rules) {
            const node = expression(text)
            expect(expression(encode(node))).toEqual(node)
        }
    })
    test('局部修改互不覆盖，还原为上游值后不再保留补丁', () => {
        const e = original.events.get(10268)!
        const p = update({}, e.id, { fields: { exclude: null }, pool: [] })
        const q = update(p, e.id, { fields: { event: '改动' } })
        expect(validate(q).events.get(e.id)?.exclude).toBeUndefined()
        expect(placements(validate(q).ages, e.id)).toEqual([])
        expect(validate(p).events.get(e.id)?.event).toBe(e.event)
        expect(update(q, e.id, { fields: e, pool: placements(original.ages, e.id) })).toEqual({})
    })
    test('新增事件能被引用，删除后不会留下悬空引用', () => {
        const first = update({}, 500001, { fields: { event: '新事件', grade: 1 } })
        const both = update(first, 10024, { fields: { branch: [{ event: 500001, condition: 'INT>3' }] } })
        expect(validate(both).events.get(500001)?.event).toBe('新事件')
        expect(() => validate({ 10024: both[10024]! })).toThrow('找不到分支目标')
    })
    test('拒绝损坏的引用、运算符、年龄池和分支循环', () => {
        for (const include of ['EVT?[999999]', 'INT>4&', 'AGE=3|()', 'INT=4<3', 'EVT>3', 'EVT?[3,]', '(INT=2', 'ABC=5'])
            expect(() => validate({ 10268: { fields: { include } } })).toThrow()
        for (const weight of [0, -1, NaN, Infinity])
            expect(() => validate({ 10268: { pool: [{ from: 24, to: 24, layer: 3, weight }] } })).toThrow()
        expect(() => validate({ 10025: { fields: { branch: [{ condition: 'INT>3', event: 10024 }] } } })).toThrow('循环')
        const removed: Edits = {}
        for (const [id] of original.ages.get(1)!.event.flat()) removed[id] = { pool: [] }
        expect(() => validate(removed)).toThrow('1 岁已无可随机抽取的事件')
    })
    test('索引区分条件、分支和重复权重，按前置经历集合聚合', () => {
        const result = audit(original)
        expect(result.incoming.get(10025)).toContainEqual(expect.objectContaining({ kind: '分支入口', id: 10024 }))
        expect(result.issues.get(10048)?.some(i => i.kind === '权重')).toBe(true)
        expect(result.issues.get(20028)?.some(i => i.kind === '入口')).toBe(true)
        expect(result.issues.get(10268)?.some(i => i.note.includes('10236'))).toBe(true)
        const group = result.related(10268)
        expect(group.ids).toHaveLength(16)
        expect(group.common).toContainEqual([20076, 6])
        const cleaned = validate({ 10268: { fields: { include: original.events.get(10268)!.include!.replace(',10236]', ']') } } })
        expect(audit(cleaned).issues.get(10268)?.map(i => i.kind)).toEqual(['差异'])
    })
})

describe('固定年初状态复查设计意图', () => {
    test('给一条规则添加独立排除，保留原条件、同类剧情和婚姻中的机会', () => {
        const id = 10268
        const old = original.events.get(id)!
        const exclude = addExclusion(old.exclude, 20076)
        const draft = validate({ [id]: { fields: { exclude } } })
        const divorced = sample('divorced')
        const inspect = inspectYear(divorced)
        const before = inspect(id, original)
        const after = inspect(id, draft)
        expect(before.main).toBeCloseTo(2000 / 13540)
        expect(after.main).toBe(0)
        expect(after.matches.get('EVT?[20076]')).toBe(1)
        expect(after.probabilities.get(10269)).toBeGreaterThan(before.probabilities.get(10269)!)
        expect(draft.events.get(10269)).toBe(original.events.get(10269))
        expect(inspectYear(sample('married'))(id, draft).main).toBeCloseTo(2000 / 15541)
        const example = { name: '离婚后', id, scene: divorced, possible: false }
        expect(verify(example, original).state).toBe('未通过')
        expect(verify(example, draft).state).toBe('通过')
        expect(old.exclude).not.toContain('20076')
    })
    test('优先层退出会释放其他候选。移除属性奖励会影响成就', () => {
        const inspect = inspectYear(sample('wand'))
        const before = inspect(11451, original)
        expect(before.main).toBe(1)
        expect(before.outcomes[0]).toMatchObject({ changes: { STR: 80 }, achievements: [114, 118, 123] })
        const removed = inspect(11451, validate({ 11451: { fields: { NoRandom: true } } }))
        expect(removed.main).toBe(0)
        expect(removed.probabilities.size).toBe(37)
        expect(inspect(11451, validate({ 11451: { fields: { effect: null } } })).outcomes[0]?.achievements).toEqual([114])
    })
    test('见世面从分支进入，概率与完整的年度推演相同', () => {
        const { profile } = sample('blank')
        let state = start(profile, { charm: 4, intelligence: 6, strength: 5, money: 5, spirit: 5 }, [1004, 1015, 1132]).state
        for (const id of [10002, 10009, 10069, 10069])
            state = next(state, profile, { choose: (_, options) => options.find(([n]) => n === id)![0] }, original).state
        const year = inspectYear({ state, profile })
        const v = year(10025, original)
        const paths = foresee(f => next(state, profile, f, original)).branches
        expect(v.main).toBe(0)
        expect(v.viaBranch).toBeGreaterThan(0)
        expect(v.viaBranch).toBeCloseTo(paths.filter(b => b.result!.events.includes(10025)).reduce((p, b) => p + b.p, 0))
        expect(v.outcomes[0]?.chain).toEqual([10024, 10025])
        expect(v.probabilities.get(10048)).toBeCloseTo(paths.filter(b => b.result!.events[0] === 10048).reduce((p, b) => p + b.p, 0))
    })
})
