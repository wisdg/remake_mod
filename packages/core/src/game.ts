import type { Achievement, Event, Talent } from '@remake/data'
import { ages, AchievementOpportunity as Ao } from '@remake/data'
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

export function next(
    state: GameState,
    profile: ProfileState,
    fate: Fate = chance,
): NextResult {
    const point = nextEventPoint(state)
    const age = point.age
    const s = produce(state, draft => {
        draft.props = propsEffect(state.props, { age: 1 })
        draft.visits.set(age, point.nth + 1)
    })
    const tr = ttr(s, profile, fate)
    const events = ages.get(age)!.event
    let event: Event['id'] | null = null
    for (const level of events) {
        const filtered = level.filter(([e]) => ec(e, tr.state, profile))
        if (filtered.length < 1) continue
        event = fate.choose(point, filtered)
        break
    }
    // 没有任何可选事件：只有强行指定还能决定
    if (event === null) event = fate.choose(point, [])
    if (event === null)
        throw new Error('No event could be picked for age ' + age)
    const er = etr(event, tr.state, profile)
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
