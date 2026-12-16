import { type Event, events } from '@remake/data'
import type { Properties, GameState, ProfileState } from './state'
import { propsEffect, createFlatState } from './state'
import { check as checkCondition } from '@remake/condition'
import type { TriggerResult } from './game'
import { produce } from 'immer'

export function blockedBy(
    event: Event['id'],
    state: GameState,
    profile: ProfileState,
    catalog = events,
) {
    const { include, exclude, NoRandom } = catalog.get(event)!
    if (NoRandom) return 'NoRandom'
    const flatState = createFlatState(state, profile)
    if (exclude && checkCondition(flatState, exclude)) return 'exclude'
    if (include && !checkCondition(flatState, include)) return 'include'
    return null
}

export function check(event: number, state: GameState, profile: ProfileState, catalog = events) {
    return !blockedBy(event, state, profile, catalog)
}

export function trigger(
    eventId: number,
    state: GameState,
    profile: ProfileState,
    catalog = events,
): TriggerResult<Event['id']> {
    const { effect, branch } = catalog.get(eventId)!
    const newState = produce(state, draft => {
        draft.events.add(eventId)
        if (!effect) return
        if (effect.LIF) draft.life += effect.LIF
        const pe: Partial<Properties> = {}
        if (effect.AGE) pe.age = effect.AGE
        if (effect.CHR) pe.charm = effect.CHR
        if (effect.INT) pe.intelligence = effect.INT
        if (effect.STR) pe.strength = effect.STR
        if (effect.MNY) pe.money = effect.MNY
        if (effect.SPR) pe.spirit = effect.SPR
        draft.props = propsEffect(draft.props, pe)
    })
    const flatState = createFlatState(newState, profile)
    if (branch) {
        for (const { condition, event } of branch) {
            if (checkCondition(flatState, condition)) {
                const result = trigger(event, newState, profile, catalog)
                return {
                    state: result.state,
                    triggers: [eventId, ...result.triggers],
                }
            }
        }
    }
    return { state: newState, triggers: [eventId] }
}
