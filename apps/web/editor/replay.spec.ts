import { describe, expect, test } from 'vitest'
import { inspectYear, start } from '@remake/core'
import { audit } from './audit'
import { revive, verify } from './checks'
import { examTrial } from './exam'
import { applyEdits, original, ruleKey, validate } from './model'
import { replay } from './replay'
import { follow, sample } from './scenes'

const exam = sample('exam')
const trial = validate(examTrial({})!)

describe('年龄顺序和条件关系', () => {
    test('只提示无法按年龄递增满足前置的事件，保留同年分支', () => {
        const index = audit(original)
        const ids = [...index.issues].filter(([, list]) => list.some(i => i.kind === '时序')).map(([id]) => id)
        expect(ids.sort()).toEqual([10943, 20408])
        expect(index.earliest.get(10258)).toBe(15)
        expect(index.earliest.get(10391)).toBe(500)
        expect(index.earliest.get(20409)).toBe(500)
        expect(index.reads.get(10943)?.get(10258)).toContain('准入 · 本局有')
        expect(index.reads.get(10945)?.get(10258)).toContain('排除 · 本局有')
        const either = validate({ 10943: { fields: { include: 'EVT?[10940]|EVT?[10258]' } } })
        expect(audit(either).earliest.get(10943)).toBe(15)
    })

    test('14 岁的试验只增加一个入口，不替换旧条件和权重', () => {
        const school = sample('school')
        const check = inspectYear(school)
        const old = check(10258, original)
        const now = check(10258, trial)
        expect(old.main).toBe(0)
        expect(now.main).toBeCloseTo(100 / 2504, 8)
        expect(now.competitors).toEqual(new Set(old.probabilities.keys()))
        expect(now.competitors.size).toBe(44)
        for (const id of now.competitors) expect(now.probabilities.get(id)!).toBeLessThan(old.probabilities.get(id)!)
        const intent = follow(school, now.outcomes[0]!)
        const failed = inspectYear(intent)(10943, trial)
        expect(failed.main).toBe(1)
        const enlist = inspectYear(follow(intent, failed.outcomes[0]!))(10259, trial)
        expect(enlist.main).toBe(1)
        expect(enlist.outcomes[0]?.achievements).toContain(153)
        expect(audit(trial).earliest.get(10943)).toBe(15)
        expect(replay(exam, trial)).toMatchObject({ kind: 'complete', first: undefined })
        expect(examTrial({ 10258: { pool: [] } })).toBeUndefined()
        expect(examTrial({ 10258: { fields: { include: null } } })).toBeUndefined()
    })

    test('缩小试验范围，避免提前开启仅有农村经历的人生', () => {
        const school = sample('school')
        const rural = { ...school, state: { ...school.state, events: new Set([10009]) } }
        expect(inspectYear(rural)(10258, trial).main).toBe(0)
        expect(inspectYear(rural)(10258, validate({ 10258: { pool: examTrial({})![10258]!.pool } })).main).toBeGreaterThan(0)
    })

    test('军旅和高中共同影响 18 岁，低优先级的倒流不参与竞争', () => {
        const scene = replay({ ...exam, trace: exam.trace!.slice(0, 18) }, original)
        if (scene.kind !== 'complete') throw Error('路径中断')
        const check = inspectYear(scene.scene)
        expect(check(11077, original).competitors).toContain(10260)
        expect(check(11468, original).main).toBe(0)
        expect(check(11468, original).reasons).toContain('资格通过，但第 3 层优先')
    })
})

describe('重走原路径', () => {
    test('返老还童落点改变，固定快照通过，重走应定位到 64 岁', () => {
        const draft = validate({ 11469: { fields: { effect: { AGE: -49 } } } })
        const example = { name: '中考', id: 10943, scene: exam, possible: true }
        expect(verify(example, draft).state).toBe('通过')
        const report = verify({ ...example, path: true }, draft)
        expect(report.state).toBe('未通过')
        expect(report.text).toContain('64 岁 #11469')
        const route = replay(exam, draft)
        if (route.kind !== 'blocked') throw Error('未识别落点变化')
        expect(route.stop.before.trace).toHaveLength(64)
        expect(route.stop.before.state.props.current.age).toBe(63)
        expect(inspectYear(route.stop.before)(11469, draft).main).toBeGreaterThan(0)
        expect(exam.state.props.current.age).toBe(14)
    })

    test('区分第一次数值变化和后续首次无法命中的事件', () => {
        const draft = validate({ 10002: { fields: { effect: { INT: 4 } } } })
        const route = replay(exam, draft)
        if (route.kind !== 'blocked') throw Error('应当失去普通高中资格')
        expect(route.first?.step.entry).toBe(0)
        expect(route.first?.reason).toContain('智力 4 → 8')
        expect(route.stop.step.entry).toBe(15)
        expect(route.stop.reason).toContain('#10944')
        expect(route.stop.before.state.props.current.intelligence).toBe(8)
    })

    test('数值改变但仍能走完时，用重算后的属性验证下一年', () => {
        const scene = sample('school')
        const draft = validate({ 10002: { fields: { effect: { STR: -3 } } }, 10258: examTrial({})![10258]! })
        const example = { name: '14 岁意愿', id: 10258, scene, possible: true }
        expect(verify(example, draft).state).toBe('通过')
        expect(verify({ ...example, path: true }, draft)).toMatchObject({ state: '未通过' })
        expect(replay(scene, draft)).toMatchObject({ kind: 'complete', first: { step: { entry: 0 } } })
    })

    test('禁止抽取、删除、改道、提前结束都不能偷偷换成其他事件', () => {
        for (const fields of [
            { NoRandom: true },
            { branch: [{ event: 10943, condition: 'STR>0' }] },
            { effect: { LIF: -1 } },
        ]) {
            expect(replay(exam, validate({ 10258: { fields } }))).toMatchObject({ kind: 'blocked', stop: { step: { entry: 16 } } })
        }
        const catalog = applyEdits({ 10258: { pool: [] } })
        catalog.events.delete(10258)
        expect(replay(exam, catalog)).toMatchObject({ kind: 'blocked', stop: { step: { entry: 16 } } })
    })

    test('随机天赋按实际落点重走，不在缺记录时重抽', () => {
        const { profile } = sample('blank')
        const origin = start(profile, { charm: 4, intelligence: 4, strength: 8, money: 4, spirit: 5 }, [2015]).state
        const scene = { profile, state: origin, origin, trace: [] }
        const step = follow(scene, inspectYear(scene)(10002, original).outcomes[0]!)
        expect(step.trace![0]!.rolls).toHaveLength(1)
        const copy = JSON.parse(JSON.stringify(step, (_, v) =>
            v instanceof Set ? { set: [...v] } : v instanceof Map ? { map: [...v] } : v), revive)
        expect(replay(copy, original)).toMatchObject({ kind: 'complete', scene: { state: step.state } })
        copy.trace[0].rolls = []
        expect(replay(copy, original).kind).not.toBe('complete')
    })

    test('旧快照和手动干预仍可单独试算，不能冒充自然路径', () => {
        expect(replay({ state: exam.state, profile: exam.profile }, original).kind).toBe('unknown')
        expect(replay({ ...exam, detached: '手动干预' }, original).kind).toBe('unknown')
        expect(replay({ ...exam, trace: [{ ...exam.trace![0]!, instant: true }] }, original).kind).toBe('unknown')
    })

    test('文案修改复用索引，删除可选条件和调整分支目标仍会重算', () => {
        expect(ruleKey({ 10258: { fields: { event: '改写', postEvent: '续写' } } })).toBe(ruleKey({}))
        const key = ruleKey({ 10258: { fields: { include: null, branch: [{ event: 10943, condition: 'AGE=14' }] } } })
        const rules = applyEdits(JSON.parse(key))
        expect(rules.events.get(10258)?.include).toBeUndefined()
        expect(rules.events.get(10258)?.branch?.[0]?.event).toBe(10943)
    })
})
