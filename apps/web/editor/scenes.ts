import { actualAge, next, start, type inspectYear, type ProfileState } from '@remake/core'
import type { Occurrence, TracedScene } from '../src/mod/trace'
import { original } from './model'
import { ages, events } from '@remake/data'
import { replay } from './replay'
import { revive } from './checks'

export type Prediction = ReturnType<ReturnType<typeof inspectYear>>

export function fromGame(): TracedScene | undefined {
    const raw = sessionStorage.getItem('remake:scene')
    if (!raw) return
    const scene: TracedScene = JSON.parse(raw, revive)
    const check = replay(scene, { ages, events })
    if (check.kind === 'unknown') scene.detached = check.reason
    else if (check.kind === 'blocked' || check.first || !sameState(scene, check.scene))
        scene.detached = '载入时已无法按当前文件还原游戏记录，可能有手动干预或数据版本不同'
    return scene
}

function sameState(a: TracedScene, b: TracedScene) {
    const fingerprint = ({ state }: TracedScene) => JSON.stringify([
        state.life, state.props, [...state.events], [...state.talents], [...state.achievements],
        [...state.visits], [...state.talentTriggers],
    ])
    return fingerprint(a) === fingerprint(b)
}

export function follow(scene: TracedScene, outcome: Prediction['outcomes'][number]): TracedScene {
    const { state, rolls } = outcome.resolve()
    const step = { actual: actualAge(state), entry: scene.state.props.current.age + 1,
        after: state.props.current.age, events: outcome.chain, rolls, props: state.props.current,
        achievements: outcome.achievements, life: state.life }
    return { ...scene, state, trace: [...(scene.trace ?? []), step] }
}

/** 用原版可实际选到的事件逐年重放，固定年初状态，再比较各个版本。 */
export function sample(path: 'divorced' | 'married' | 'wand' | 'return' | 'exam' | 'school' | 'blank'): TracedScene {
    const profile: ProfileState = { times: 0, talents: new Set(), events: new Set(), achievements: new Set() }
    const wand = path === 'wand' || path === 'return'
    const school = path === 'exam' || path === 'school'
    const stats = school ? { charm: 4, intelligence: 4, strength: 8, money: 4, spirit: 5 }
        : { charm: wand ? 5 : 4, intelligence: wand ? 5 : 6, strength: 5, money: 5, spirit: 5 }
    const ids = path === 'blank' ? [] : school ? [1004, 1133, 1132]
        : path === 'wand' ? [1004, 1036, 1131] : [1004, 1131, 1132]
    const origin = start(profile, stats, ids).state
    let state = origin
    const trace: Occurrence[] = []
    if (path === 'blank') return { state, profile, trace, origin }
    const family: Record<number, number> = {
        0: 10002, 1: 10009, 4: 10012, 8: 10101, 12: 10156, 14: 10157, 17: 10230,
        22: path === 'divorced' ? 10275 : 10070, 23: 10273,
    }
    const exam: Record<number, number> = {
        0: 10002, 1: 10010, 3: 10824, 6: 10870, 12: 10940, 15: 10945, 16: 10258, 17: 10259,
        18: 10260, 19: 10260, 20: 10260, 21: 10260, 22: 10264, 31: 11171, 32: 11240, 64: 11469,
    }
    const route = wand ? [10002, 10009, 10003, 10005, 10012, 10008, 10012, 10012, 10101, 10022, 10024, 10069]
        : school ? Array.from({ length: path === 'exam' ? 65 : 14 }, (_, i) => exam[i] ?? 10069)
        : Array.from({ length: 24 }, (_, i) => family[i] ?? 10069)
    if (path === 'return') {
        route.push(11451, ...Array<number>(7).fill(11452), 11454)
        for (let age = 21; age < 61; age++) route.push(age === 28 ? 10236 : 10069)
        route.push(11469)
    }
    for (const id of route) {
        const result = next(state, profile, {
            choose(_, options) {
                const chosen = options.find(([n, weight]) => n === id && weight > 0)
                if (!chosen) throw Error('样例路径已失效 #' + id)
                return chosen[0]
            },
        }, original)
        state = result.state
        trace.push({ actual: actualAge(state), entry: result.age, after: state.props.current.age, events: result.events,
            props: state.props.current, life: state.life, achievements: result.achievements })
    }
    return { state, profile, trace, origin }
}
