import { next, pointKey, type GameState, type Properties } from '@remake/core'
import type { Occurrence, TracedScene } from '../src/mod/trace'
import type { Catalog } from './model'

export interface Difference {
    step: Occurrence
    reason: string
    before: TracedScene
}

export type Replay =
    | { kind: 'unknown'; reason: string }
    | { kind: 'blocked'; stop: Difference; first?: Difference }
    | { kind: 'complete'; scene: TracedScene; first?: Difference }

const attrs: Record<keyof Properties, string> = {
    age: '年龄', charm: '颜值', strength: '体质', intelligence: '智力', spirit: '快乐', money: '家境',
}

function changed(step: Occurrence, state: GameState, achievements: number[]) {
    const now = state.props.current
    const diffs: string[] = []
    if (step.props) for (const k of Object.keys(attrs) as (keyof Properties)[]) {
        if (step.props[k] !== now[k]) diffs.push(attrs[k] + ' ' + step.props[k] + ' → ' + now[k])
    }
    if (step.life !== undefined && step.life !== state.life) diffs.push('生命 ' + step.life + ' → ' + state.life)
    if (step.achievements && step.achievements.join() !== achievements.join())
        diffs.push('成就 ' + (step.achievements.join('、') || '无') + ' → ' + (achievements.join('、') || '无'))
    return diffs.join('，')
}

class Mismatch extends Error {}

/** 重走同一条人生。固定主事件和随机属性，分支、效果和成就全部由传入的规则决定。 */
export function replay(source: TracedScene, catalog: Catalog): Replay {
    const { origin, profile, trace } = source
    if (source.detached) return { kind: 'unknown', reason: source.detached }
    if (!origin || !trace) return { kind: 'unknown', reason: '这份快照没有开局或完整路径' }
    if (trace.some(t => t.instant)) return { kind: 'unknown', reason: '历史含手动插入事件，无法核对自然路径' }
    let state = origin
    let first: Difference | undefined
    const walked: Occurrence[] = []
    const snapshot = (): TracedScene => ({ state, profile, origin, trace: walked.slice() })
    for (const step of trace) {
        const difference = (reason: string): Difference => ({ step, reason, before: snapshot() })
        const stop = (reason: string): Replay => ({ kind: 'blocked', stop: difference(reason), first })
        if (state.life < 1) return stop('人生已经结束')
        if (step.entry !== state.props.current.age + 1)
            return stop('原定进入 ' + step.entry + ' 岁，重走将进入 ' + (state.props.current.age + 1) + ' 岁')
        const id = step.events[0]!
        if (!catalog.events.has(id)) return stop('主事件已删除')
        const rolls = step.rolls ?? []
        let cursor = 0
        try {
            const result = next(state, profile, {
                choose(point, options) {
                    if (point.kind === 'event') {
                        if (cursor !== rolls.length) throw new Mismatch('原路径中的随机属性没有再次触发')
                        const pick = options.find(([n, w]) => n === id && w > 0)
                        if (pick) return pick[0]
                        const event = catalog.events.get(id)!
                        if (event.NoRandom) throw new Mismatch('禁止随机抽取')
                        const levels = catalog.ages.get(step.entry)?.event ?? []
                        const layer = levels.findIndex(l => l.some(([n]) => n === id))
                        if (layer < 0) throw new Mismatch('已不在该年龄池')
                        const other = options[0]?.[0]
                        const winner = levels.findIndex(l => l.some(([n]) => n === other))
                        const hint = winner >= 0 && winner < layer ? '第 ' + (winner + 1) + ' 层优先，' : ''
                        throw new Mismatch(hint + (other ? '未进入候选，可选事件包括 #' + other : '本年没有候选'))
                    }
                    const roll = rolls[cursor++]
                    if (!roll || roll.key !== pointKey(point)) throw new Mismatch('随机属性触发顺序改变，缺少 ' + pointKey(point))
                    const pick = options.find(([v, w]) => v === roll.value && w > 0)
                    if (!pick) throw new Mismatch('原随机属性已不可选')
                    return pick[0]
                },
            }, catalog)
            if (step.events.join() !== result.events.join())
                return stop('事件链 ' + step.events.join(' → ') + ' 变为 ' + result.events.join(' → '))
            const after = result.state.props.current.age
            if (step.after !== after)
                return stop('年龄落点从 ' + step.after + ' 岁变为 ' + after + ' 岁，下一年将进入 ' + (after + 1) + ' 岁')
            if ((result.end && (walked.length + 1 < trace.length || source.state.life > 0)) ||
                (!result.end && walked.length + 1 === trace.length && source.state.life <= 0))
                return stop(result.end ? '人生提前结束' : '原本结束的人生仍可继续')
            const reason = changed(step, result.state, result.achievements)
            if (reason && !first) first = difference(reason)
            state = result.state
            walked.push({ ...step, props: state.props.current, life: state.life, achievements: result.achievements })
        } catch (err) {
            if (err instanceof Mismatch) return stop(err.message)
            return { kind: 'unknown', reason: step.entry + ' 岁推演出错 · ' + (err as Error).message }
        }
    }
    return { kind: 'complete', scene: snapshot(), first }
}

export function describeDifference(d: Difference) {
    const { entry, actual, events } = d.step
    return (actual === entry ? '' : '实际 ' + actual + ' 岁 · ') + entry + ' 岁 #' + events[0] + ' · ' + d.reason
}
