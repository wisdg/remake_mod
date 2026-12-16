import { describe, test, expect } from 'bun:test'
import { createStore } from 'jotai'
import { start, pointKey, Force } from '@remake/core'
import type { ProfileState } from '@remake/core'
import {
    profileAtom,
    gameStateAtom,
    logsAtom,
    destinyAtom,
    fateHistoryAtom,
    chronicleAtom,
    yearAtom,
    rewindAtom,
    rewriteAtom,
    whenHappened,
} from '.'

const profile: ProfileState = { times: 0, talents: new Set(), events: new Set(), achievements: new Set() }
const fresh = () => {
    const store = createStore()
    store.set(profileAtom, profile)
    store.set(gameStateAtom, start(profile, { charm: 10, intelligence: 10, strength: 10, money: 10, spirit: 10 }, []).state)
    return store
}
const years = (store: ReturnType<typeof fresh>, n: number) => {
    for (let i = 0; i < n; i++) store.set(yearAtom)
}
const at = (age: number, nth = 0) => `event:${age}:${nth}`

describe('时间线', () => {
    test('每推进一年记下一个存档点；回到过去会丢弃之后的时间线', () => {
        const store = fresh()
        years(store, 4)
        expect(store.get(chronicleAtom)).toHaveLength(4)
        expect(store.get(logsAtom).map(l => l.age)).toEqual([0, 1, 2, 3])
        const history = store.get(fateHistoryAtom)
        store.set(rewindAtom, 2)
        expect(store.get(gameStateAtom)!.props.current.age).toBe(1)
        expect(store.get(logsAtom)).toHaveLength(2)
        expect(store.get(chronicleAtom)).toHaveLength(2)
        expect(store.get(fateHistoryAtom)).toEqual(history.slice(0, store.get(fateHistoryAtom).length))
        expect(store.get(fateHistoryAtom).every(r => r.key !== at(2))).toBe(true)
    })

    test('随机点发生在第几年', () => {
        const store = fresh()
        years(store, 3)
        const [h, c] = [store.get(fateHistoryAtom), store.get(chronicleAtom)]
        expect(whenHappened(at(0), h, c)).toBe(0)
        expect(whenHappened(at(2), h, c)).toBe(2)
        expect(whenHappened(at(3), h, c)).toBeNull()
    })
})

describe('改写过去', () => {
    test('提前结束导致另一个指定没有到达，完整保留原局', () => {
        const store = fresh()
        years(store, 2)
        const state = store.get(gameStateAtom)
        const logs = store.get(logsAtom)
        const history = store.get(fateHistoryAtom)
        const chapters = store.get(chronicleAtom)
        store.set(destinyAtom, new Map([[at(0), new Force(10000)], [at(1), new Force(10002)]]))
        expect(store.set(rewriteAtom)?.unreached).toEqual([at(1)])
        expect(store.get(gameStateAtom)).toBe(state)
        expect(store.get(logsAtom)).toBe(logs)
        expect(store.get(fateHistoryAtom)).toBe(history)
        expect(store.get(chronicleAtom)).toBe(chapters)
    })

    test('对已发生的年份作出不同的指定：回到那一年，按指定重走回原来的年数', () => {
        const store = fresh()
        years(store, 5)
        const before = store.get(logsAtom)
        expect(before[1]!.events[0]).not.toBe(10002)
        store.set(destinyAtom, new Map([[at(1), new Force(10002)]]))
        const r = store.set(rewriteAtom)
        expect(r).toEqual({ to: 1, replayed: 4, missed: [] })
        const logs = store.get(logsAtom)
        expect(logs).toHaveLength(5)
        expect(logs[0]).toBe(before[0]) // 之前的年份原样保留
        expect(logs[1]!.events[0]).toBe(10002)
        expect(store.get(destinyAtom).size).toBe(0) // 已生效的指定被移除
        expect(store.get(chronicleAtom)).toHaveLength(5)
    })

    test('指定与已发生的结果相同、或尚未发生：无需改写', () => {
        const store = fresh()
        years(store, 3)
        const happened = store.get(logsAtom)[1]!.events[0]!
        store.set(destinyAtom, new Map<string, unknown>([[at(1), new Force(happened)], [at(9), new Force(10002)]]))
        expect(store.set(rewriteAtom)).toBeNull()
        expect(store.get(logsAtom)).toHaveLength(3)
        expect(store.get(destinyAtom).has(at(9))).toBe(true)
    })

    test('时光倒流后同一年龄的两次经历互不干扰', () => {
        const store = fresh()
        years(store, 2) // 0、1 岁
        // 2 岁强行发生“时光倒流 5 年”(#11468)：回到 -3 岁……用年龄夹到 0 之前不便，改在 6 岁测试
        years(store, 4) // 2~5 岁
        store.set(destinyAtom, new Map([[at(6), new Force(11468)]]))
        years(store, 1)
        expect(store.get(gameStateAtom)!.props.current.age).toBe(1)
        years(store, 5) // 重新走过 2~6 岁
        const state = store.get(gameStateAtom)!
        expect(state.props.current.age).toBe(6)
        expect(state.visits.get(6)).toBe(2)
        const keys = store.get(fateHistoryAtom).map(r => r.key)
        expect(keys.filter(k => k === at(6))).toHaveLength(1)
        expect(keys.filter(k => k === at(6, 1))).toHaveLength(1)
        // 改写第一次的 6 岁：只会回到第一次发生的那一年，其后的整段（含倒流与重走）重新演进
        store.set(destinyAtom, new Map([[at(6), new Force(10002)]]))
        const logsBefore = store.get(logsAtom).length
        const r = store.set(rewriteAtom)
        expect(r!.to).toBe(6)
        expect(store.get(logsAtom)[6]!.events[0]).toBe(10002)
        expect(store.get(logsAtom).length).toBe(logsBefore)
        expect(pointKey({ kind: 'event', age: 6, nth: 1 })).toBe(at(6, 1))
    })
})
