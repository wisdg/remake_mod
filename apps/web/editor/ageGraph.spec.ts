import { describe, expect, test } from 'vitest'
import { actualAge, inspectYear, next, propsEffect } from '@remake/core'
import { traceLogs } from '../src/mod/trace'
import { ageGraph } from './ageGraph'
import { original } from './model'
import { follow, sample } from './scenes'

describe('按规则年龄排列的单局路径', () => {
    test('第二次 15 岁与第一次同列，64 岁向左连到 14 岁，不会多抽一年', () => {
        const scene = sample('exam')
        const view = inspectYear(scene)(10943, original)
        expect(view.actualAge).toBe(65)
        expect(view.age).toBe(15)
        expect(view.main).toBe(1)
        expect(scene.state.visits.get(14)).toBe(1)
        const graph = ageGraph(scene, original, 10943, false, view.outcomes[0])
        expect(graph.ages).toEqual([12, 14, 15, 16, 64])
        const both = graph.nodes.filter(n => n.entry === 15)
        expect(both.map(n => n.events)).toEqual([[10945], [10943]])
        expect(both[0]!.x).toBe(both[1]!.x)
        expect(both[1]!.y).toBeGreaterThan(both[0]!.y)
        const drop = graph.edges.findIndex(e => e.delta === -50)
        expect(graph.nodes[drop]!.x).toBeGreaterThan(graph.nodes[drop + 1]!.x)
        expect(graph.nodes[drop + 1]).toMatchObject({ landing: true, events: [], actual: 64, entry: 14 })
        const chosen = follow(scene, view.outcomes[0]!)
        expect(chosen.state.visits.get(15)).toBe(2)
        expect(chosen.state.visits.get(14)).toBe(1)
        expect(actualAge(chosen.state)).toBe(65)
        expect(actualAge(scene.state)).toBe(64)
    })

    test('返老还童后可再次进入 12 岁，推演结果与游戏一致', () => {
        const scene = sample('return')
        const outcome = inspectYear(scene)(11451, original).outcomes[0]!
        const chosen = follow(scene, outcome)
        expect(chosen.state).toEqual(next(scene.state, scene.profile, undefined, original).state)
        expect(chosen.trace?.at(-1)).toMatchObject({ actual: 62, entry: 12, after: 12 })
        expect(chosen.state.visits.get(12)).toBe(2)
    })

    test('渡劫的后续分支修正年龄，整条分支只占一次年度推进', () => {
        const blank = sample('blank')
        const state = { ...blank.state, props: propsEffect(blank.state.props, { age: 500 }),
            events: new Set([10377]), talents: new Set([1134]), visits: new Map(Array.from({ length: 500 }, (_, i) => [i, 1])) }
        const scene = { ...blank, state }
        const result = inspectYear(scene)(20409, original)
        expect(result.main).toBe(0)
        expect(result.viaBranch).toBe(1)
        const outcome = result.outcomes[0]!
        expect(outcome.chain).toEqual([10391, 10392, 20409])
        const graph = ageGraph(scene, original, 20409, false, outcome)
        expect(graph.ages).toEqual([0, 500])
        expect(graph.edges[0]?.delta).toBe(-500)
        expect(follow(scene, outcome).state.props.current.age).toBe(0)
    })

    test('即时插入与上一年共用实际年龄，历史落点不受草稿影响', () => {
        const blank = sample('blank')
        const common = { props: blank.state.props.current, end: false, talents: [], achievements: [] }
        const trace = traceLogs([
            { ...common, age: -1, insertedAt: -1, events: [10069] },
            { ...common, age: 0, events: [10002] },
            { ...common, age: 0, insertedAt: 0, events: [10069] },
            { ...common, age: 1, ageAfter: -4, events: [11468] },
        ])
        expect(trace.map(t => t.actual)).toEqual([-1, 0, 0, 1])
        expect(trace.at(-1)).toMatchObject({ entry: 1, after: -4 })
    })
})
