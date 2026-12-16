import type { Achievement, Event, Talent } from '@remake/data'
import { ages, events, AchievementOpportunity as Ao } from '@remake/data'
import type { GameState, ProfileState } from './state'
import { createState, nextProfile, propsEffect } from './state'
import { summary as stateSummary } from './state'
import type { ReplacementResult, AdditionalPoints } from './talent'
import { pull, exclude, replacement, additionalPoints } from './talent'
import { trigger as ttr } from './talent'
import { trigger as atr } from './achievement'
import { trigger as etr, check as ec } from './event'
import { chance, type Fate, type Point } from './fate'
import { produce, enableMapSet } from 'immer'
enableMapSet()

export interface TriggerResult<T> {
    state: GameState
    triggers: T[]
}
export interface PickResult {
    talents: ReplacementResult
    additionalPoints: AdditionalPoints
}
/** 天赋选定后开盲盒 */
export function pick(talents: Iterable<Talent['id']>, fate: Fate = chance): PickResult {
    const r = replacement(talents, fate)
    const ap = additionalPoints(r.talents)
    return { talents: r, additionalPoints: ap }
}

export interface StartResult {
    state: GameState
    achievements: Achievement['id'][]
}
export function start(
    profile: ProfileState,
    ...args: Parameters<typeof createState>
): StartResult {
    const state = createState(...args)
    const ar = atr(Ao.Start, state, profile)
    return { state: ar.state, achievements: ar.triggers }
}
export interface NextResult {
    state: GameState
    age: number
    achievements: Achievement['id'][]
    events: Event['id'][]
    talents: Talent['id'][]
    end: boolean
}

/** 下一年的事件随机点：下一个年龄，以及该年龄是第几次到达 */
export function nextEventPoint(state: GameState): Extract<Point, { kind: 'event' }> {
    const age = state.props.current.age + 1
    return { kind: 'event', age, nth: state.visits.get(age) ?? 0 }
}

export const world = { ages, events }

/** 天赋效果结算后，第一个非空层参与主事件抽取。编辑预览可传入独立的数据副本。 */
export function prepareYear(
    state: GameState,
    profile: ProfileState,
    fate: Fate,
) {
    const point = nextEventPoint(state)
    const age = point.age
    const s = produce(state, draft => {
        draft.props = propsEffect(state.props, { age: 1 })
        draft.visits.set(age, point.nth + 1)
    })
    const tr = ttr(s, profile, fate)
    return { point, tr }
}

export function candidates({ point, tr }: ReturnType<typeof prepareYear>, profile: ProfileState, catalog = world) {
    const age = point.age
    const levels = catalog.ages.get(age)?.event
    if (!levels) throw new Error(`年龄 ${age} 没有事件池`)
    for (const [i, level] of levels.entries()) {
        const options = level.filter(([e]) => ec(e, tr.state, profile, catalog.events))
        if (options.length) return { point, tr, options, layer: i + 1 }
    }
    return { point, tr, options: [], layer: null }
}

export function next(
    state: GameState,
    profile: ProfileState,
    fate: Fate = chance,
    catalog = world,
): NextResult {
    const { point, tr, options } = candidates(prepareYear(state, profile, fate), profile, catalog)
    const age = point.age
    const event = fate.choose(point, options)
    if (event === null)
        throw new Error('No event could be picked for age ' + age)
    const er = etr(event, tr.state, profile, catalog.events)
    const ar = atr(Ao.Trajectory, er.state, profile)
    const end = ar.state.life < 1
    return {
        state: ar.state,
        age,
        achievements: ar.triggers,
        events: er.triggers,
        talents: tr.triggers,
        end,
    }
}

export interface SummaryResult {
    state: GameState
    summary: number
    achievements: Achievement['id'][]
}
export function summary(
    state: GameState,
    profile: ProfileState,
): SummaryResult {
    const ar = atr(Ao.Summary, state, profile)
    const s = stateSummary(ar.state)
    return { state: ar.state, summary: s, achievements: ar.triggers }
}

export interface EndResult {
    profile: ProfileState
    achievements: Achievement['id'][]
}

export function end(
    state: GameState,
    profile: ProfileState,
    locked?: Talent['id'][],
) {
    const ar = atr(Ao.End, state, profile)
    const p = nextProfile(profile, ar.state, locked)
    return { profile: p, achievements: ar.triggers }
}

export { pull, exclude }
