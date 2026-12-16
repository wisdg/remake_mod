import { check } from '@remake/condition'
import { AchievementOpportunity } from '@remake/data'
import { pickWeight, type WeightItem } from '@remake/vitex'
import { trigger as award } from './achievement'
import { blockedBy, trigger } from './event'
import { foresee } from './fate'
import { candidates, prepareYear, world } from './game'
import { actualAge, createFlatState, type GameState, type ProfileState } from './state'

export interface Scene {
    state: GameState
    profile: ProfileState
}

interface Outcome {
    chain: number[]
    achievements: number[]
    changes: Record<string, number>
    p: number
    /** 以此事件链为条件，按各条天赋路径的概率选取年度结算后的状态。 */
    follow: () => GameState
    /** 连同命中的随机属性一起保留，供日后按原选择复查。 */
    resolve: () => Resolved
}

interface Resolved {
    state: GameState
    rolls: { key: string; value: unknown }[]
}

/** 同一处境只结算一次随机天赋。超出穷举上限时，各版规则共用同一批样本。 */
export function inspectYear({ state, profile }: Scene) {
    if (state.life < 1) throw new Error('这段人生已结束')
    const age = state.props.current.age + 1
    const f = foresee(fate => prepareYear(state, profile, fate), { budget: 625, samples: 400 })

    return (id: number, catalog = world) => {
        const event = catalog.events.get(id)
        const pool = catalog.ages.get(age)?.event ?? []
        const inPool = pool.some(l => l.some(([n]) => n === id))
        const tests = [event?.include, event?.exclude].flatMap(s => s ? s.split(/[()&|]/).map(t => t.trim()).filter(Boolean) : [])
        const initial = createFlatState(state, profile)
        const membership = { EVT: initial.EVT, TLT: initial.TLT, AEVT: initial.AEVT, ATLT: initial.ATLT, AACH: initial.AACH }
        const matches = new Map<string, number>()
        const probabilities = new Map<number, number>()
        const competitors = new Set<number>()
        const reasons = new Set<string>()
        const outcomes = new Map<string, { result: Outcome; paths: WeightItem<Resolved>[] }>()
        let viaBranch = 0
        let empty = 0
        for (const b of f.branches) {
            if (!b.result) throw b.error
            const { options, layer, tr } = candidates(b.result, profile, catalog)
            const total = options.reduce((s, [, w]) => s + w, 0)
            const weight = options.reduce((s, [n, w]) => n === id ? s + w : s, 0)
            if (!total) empty += b.p
            const blocked = event && blockedBy(id, tr.state, profile, catalog.events)
            if (!event) reasons.add('此版本没有该事件')
            else if (event.NoRandom) reasons.add('禁止随机抽取')
            else if (!inPool) reasons.add('未加入该年龄池')
            else if (blocked === 'exclude') reasons.add('命中排除条件')
            else if (blocked === 'include') reasons.add('未满足准入条件')
            else if (weight) reasons.add('第 ' + layer + ' 层 · 权重 ' + weight + ' / ' + total)
            else reasons.add('资格通过，但第 ' + layer + ' 层优先')
            const flat = createFlatState(tr.state, profile)
            for (const term of new Set(tests)) {
                matches.set(term, (matches.get(term) ?? 0) + (check(flat, term) ? b.p : 0))
            }
            for (const [n, w] of options) {
                const p = b.p * w / total
                probabilities.set(n, (probabilities.get(n) ?? 0) + p)
                if (weight && n !== id && w > 0) competitors.add(n)
                if (n !== id && !catalog.events.get(n)?.branch?.length) continue
                const { state: after, triggers: chain } = trigger(n, tr.state, profile, catalog.events)
                if (!chain.includes(id)) continue
                if (n !== id) viaBranch += p
                const { triggers: achievements, state: final } = award(AchievementOpportunity.Trajectory, after, profile)
                const end = createFlatState(after, profile)
                const changes: Record<string, number> = {}
                for (const k of ['AGE', 'CHR', 'INT', 'STR', 'MNY', 'SPR', 'LIF'] as const) {
                    if (flat[k] !== end[k]) changes[k] = end[k] - flat[k]
                }
                const key = JSON.stringify([chain, achievements, changes])
                const path = { state: final, rolls: b.path.map(({ key, value }) => ({ key, value })) }
                const found = outcomes.get(key)
                if (found) {
                    found.paths.push([path, p])
                    found.result.p += p
                } else {
                    const paths: WeightItem<Resolved>[] = [[path, p]]
                    const resolve = () => pickWeight(paths)!
                    outcomes.set(key, { paths, result: { chain, achievements, changes, p, resolve, follow: () => resolve().state } })
                }
            }
        }
        return { age, actualAge: actualAge(state) + 1, exact: f.exact, main: probabilities.get(id) ?? 0, viaBranch, empty, probabilities,
            matches, membership, competitors, reasons: [...reasons], outcomes: [...outcomes.values()].map(o => o.result) }
    }
}
