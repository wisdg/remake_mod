import type { Talent, Event } from '@remake/data'
import { pickWeight, type WeightItem } from '@remake/vitex'
import type { Properties } from './state'

/**
 * 随机点：游戏中每一处由命运决定的选择。
 * - replace：天赋盲盒开出什么
 * - property：随机属性天赋第 times 次触发加到哪一项
 * - event：某一年发生哪个事件。时光倒流会让同一年龄再走一遍，所以事件点由
 *   “年龄 + 该年龄第几次到达（nth，从 0 起）”确定：同一个点不会被两次经历混用
 */
export type Point =
    | { kind: 'replace'; talent: Talent['id'] }
    | { kind: 'property'; talent: Talent['id']; times: number }
    | { kind: 'event'; age: number; nth: number }

export type PointValue<P extends Point> = P extends { kind: 'replace' }
    ? Talent['id']
    : P extends { kind: 'property' }
      ? keyof Properties
      : Event['id']

export function pointKey(p: Point): string {
    switch (p.kind) {
        case 'replace':
            return `replace:${p.talent}`
        case 'property':
            return `property:${p.talent}:${p.times}`
        case 'event':
            return `event:${p.age}:${p.nth}`
    }
}

/** pointKey 的逆运算 */
export function pointOfKey(key: string): Point {
    const [kind, a, b] = key.split(':')
    if (kind === 'replace') return { kind, talent: Number(a) }
    if (kind === 'property') return { kind, talent: Number(a), times: Number(b) }
    return { kind: 'event', age: Number(a), nth: Number(b) }
}

/**
 * 强行指定：无视条件，让该结果发生（即便当前的概率为 0）。
 * 普通指定是“以它成立为条件”看待未来；强行指定是干预：直接把它写进未来，不改变上游各点的概率。
 * 目前只用于事件。
 */
export class Force<V = unknown> {
    constructor(readonly value: V) {}
}
export const unforce = (pin: unknown) => (pin instanceof Force ? pin.value : pin)

/** 命运：在随机点上从带权选项中作出选择（无可选项时为 null） */
export interface Fate {
    choose<P extends Point>(point: P, options: WeightItem<PointValue<P>>[]): PointValue<P> | null
    /** 该点被指定的结果（普通指定仅当它在选项中时有效；Force 则无条件生效） */
    forced?(point: Point): unknown
}

/** 天意：按权重随机 */
export const chance: Fate = {
    choose: (_, options) => pickWeight(options),
}

/** 被指定的命运：指定且可达的点取指定值，其余按 base 决定 */
export function destined(overrides: ReadonlyMap<string, unknown>, base: Fate = chance): Fate {
    if (!overrides.size) return base
    const forced = (point: Point) => overrides.get(pointKey(point))
    return {
        forced,
        choose(point, options) {
            const v = forced(point)
            if (v instanceof Force) return v.value as PointValue<typeof point>
            if (v !== undefined && options.some(([o, w]) => o === v && w > 0)) return v as PointValue<typeof point>
            return base.choose(point, options)
        },
    }
}

/** 一次选择：p 为条件概率；alternatives 为该点的自然分布（不受指定影响） */
export interface Choice {
    point: Point
    key: string
    value: unknown
    p: number
    alternatives: [unknown, number][]
    /** 指定状态：未指定 / 已按指定 / 指定值不在选项中（不可达） / 强行指定（无视选项） */
    forced: 'no' | 'yes' | 'unreachable' | 'force'
}

export interface Branch<R> {
    /** 整条分支的概率 */
    p: number
    path: Choice[]
    result?: R
    /** 该分支在游戏逻辑中抛出的错误 */
    error?: unknown
}

export interface Foresight<R> {
    branches: Branch<R>[]
    /** false：分支过多，改为抽样估计 */
    exact: boolean
}

function normalize<T>(options: WeightItem<T>[]): [T, number][] {
    const live = options.filter(([, w]) => w > 0)
    const total = live.reduce((s, [, w]) => s + w, 0)
    return live.map(([v, w]) => [v, w / total])
}

/**
 * 预见：用真正的游戏逻辑把所有随机点的每个分支都走一遍，得到精确的分支与概率。
 * 指定的点只走指定分支。分支数超过 budget 时改为抽样 samples 次估计。
 */
export function foresee<R>(
    run: (fate: Fate) => R,
    { overrides = new Map(), budget = 20000, samples = 4000 }: { overrides?: ReadonlyMap<string, unknown>; budget?: number; samples?: number } = {},
): Foresight<R> {
    const forcedOf = (point: Point, alternatives: [unknown, number][]) => {
        const v = overrides.get(pointKey(point))
        if (v === undefined) return { state: 'no' as const }
        if (v instanceof Force) return { state: 'force' as const, value: v.value }
        if (alternatives.some(([o]) => o === v)) return { state: 'yes' as const, value: v }
        return { state: 'unreachable' as const }
    }
    const once = (decide: (depth: number, alternatives: [unknown, number][]) => number) => {
        const path: Choice[] = []
        const fate: Fate = {
            choose(point, options) {
                const alternatives = normalize(options)
                const f = forcedOf(point, alternatives)
                // 没有任何可选项时，只有强行指定还能决定结果
                if (!alternatives.length && f.state !== 'force') return null
                let value: unknown
                let p: number
                if (f.state === 'yes' || f.state === 'force') {
                    // 被指定的点视为只有一个选项，保持与穷举脚本的深度对齐
                    decide(path.length, [[f.value, 1]])
                    value = f.value
                    p = 1
                } else {
                    const i = decide(path.length, alternatives)
                    ;[value, p] = alternatives[i]!
                }
                path.push({ point, key: pointKey(point), value, p, alternatives, forced: f.state })
                return value as PointValue<typeof point>
            },
        }
        const branch: Branch<R> = { p: 1, path }
        try {
            branch.result = run(fate)
        } catch (error) {
            branch.error = error
        }
        branch.p = path.reduce((acc, c) => acc * c.p, 1)
        return branch
    }

    // 深度优先穷举：script[d] 为第 d 个（未指定的）选择点所取的选项序号
    const branches: Branch<R>[] = []
    const script: number[] = []
    const widths: number[] = []
    for (;;) {
        const branch = once((d, alternatives) => {
            widths[d] = alternatives.length
            if (d >= script.length) script.push(0)
            return script[d]!
        })
        const depth = branch.path.length
        script.length = depth
        branches.push(branch)
        if (branches.length > budget) break
        let d = depth - 1
        while (d >= 0 && script[d]! + 1 >= widths[d]!) d--
        if (d < 0) return { branches, exact: true }
        script[d]!++
        script.length = d + 1
    }

    // 抽样估计
    const sampled: Branch<R>[] = []
    for (let i = 0; i < samples; i++) {
        const b = once((_, alternatives) => {
            let mark = Math.random()
            for (let j = 0; j < alternatives.length; j++) {
                mark -= alternatives[j]![1]
                if (mark < 0) return j
            }
            return alternatives.length - 1
        })
        sampled.push({ ...b, p: 1 / samples })
    }
    return { branches: sampled, exact: false }
}

/**
 * 某随机点的分布（各分支汇总）：返回到达该点的概率与各取值的概率（条件于到达）。
 * 被指定的点仍给出自然分布，并标出指定值。
 */
export function distributionAt<R>(foresight: Foresight<R>, key: string) {
    let reach = 0
    const values = new Map<unknown, number>()
    let forced: Choice['forced'] = 'no'
    let forcedValue: unknown
    for (const b of foresight.branches) {
        const c = b.path.find(c => c.key === key)
        if (!c) continue
        reach += b.p
        if (c.forced === 'yes' || c.forced === 'force') {
            forced = c.forced
            forcedValue = c.value
            for (const [v, p] of c.alternatives) values.set(v, (values.get(v) ?? 0) + b.p * p)
        } else {
            if (c.forced === 'unreachable') forced = 'unreachable'
            values.set(c.value, (values.get(c.value) ?? 0) + b.p)
        }
    }
    if (reach > 0) for (const [v, p] of values) values.set(v, p / reach)
    return { reach, values, forced, forcedValue }
}

/* ---------- 以指定为条件 ---------- */

/** 选择在该点的自然概率（不受指定影响） */
const naturalOf = (c: Choice) => c.alternatives.find(([v]) => v === c.value)?.[1] ?? 0

/**
 * 以“所有指定都成立”为条件重新加权：
 * 分支权重 × 其中被指定选择的自然概率，并去掉含不可达指定的分支，再归一化。
 * 强行指定是干预而非条件，不参与加权。
 * 结果即 P(分支 | 所有在此出现的指定都取指定值)，前面的随机点因此受后面指定的约束。
 * 若没有任何分支能同时满足全部指定，返回原预见并标记 consistent = false
 * （此时按“走到时能强制则强制”的原语义）。
 */
export function condition<R>(f: Foresight<R>): Foresight<R> & { consistent: boolean } {
    const weighted: Branch<R>[] = []
    let total = 0
    for (const b of f.branches) {
        if (b.path.some(c => c.forced === 'unreachable')) continue
        let w = b.p
        for (const c of b.path) if (c.forced === 'yes') w *= naturalOf(c)
        if (w <= 0) continue
        weighted.push({ ...b, p: w })
        total += w
    }
    if (total <= 0) return { ...f, consistent: false }
    for (const b of weighted) b.p /= total
    return { branches: weighted, exact: f.exact, consistent: true }
}

/**
 * 在指定下实际运行一次：只考虑 relevant 的指定；没有相关指定时按天意直接运行，
 * 否则从条件分布中抽取一条分支照其执行（与预见显示的概率一致）。
 */
export function destinedRun<R>(
    run: (fate: Fate) => R,
    overrides: ReadonlyMap<string, unknown>,
    { relevant = () => true, budget = 20000, samples = 4000 }: { relevant?: (key: string) => boolean; budget?: number; samples?: number } = {},
): { result: R; realized: Realized[] } {
    const pins = new Map([...overrides].filter(([k]) => relevant(k)))
    if (!pins.size) {
        const rec = recording(chance)
        return { result: run(rec.fate), realized: rec.realized }
    }
    const f = condition(foresee(run, { overrides: pins, budget, samples }))
    let mark = Math.random()
    let chosen = f.branches.at(-1)!
    for (const b of f.branches) {
        mark -= b.p
        if (mark < 0) {
            chosen = b
            break
        }
    }
    if (chosen.error !== undefined) throw chosen.error
    return {
        result: chosen.result as R,
        realized: chosen.path.map(c => ({ point: c.point, key: c.key, value: c.value })),
    }
}

/** 实际发生的一次选择 */
export interface Realized {
    point: Point
    key: string
    value: unknown
}

/** 记录经由此命运实际作出的选择（顺序即游戏逻辑的调用顺序，与 foresee 的路径一致） */
export function recording(fate: Fate = chance): { fate: Fate; realized: Realized[] } {
    const realized: Realized[] = []
    return {
        realized,
        fate: {
            forced: fate.forced,
            choose(point, options) {
                const value = fate.choose(point, options)
                if (value !== null) realized.push({ point, key: pointKey(point), value })
                return value
            },
        },
    }
}

/** 已发生的随机点不再需要指定：移除它们（无论指定是否生效） */
export function fulfil(overrides: ReadonlyMap<string, unknown>, realized: Realized[]) {
    if (!realized.some(r => overrides.has(r.key))) return overrides
    const next = new Map(overrides)
    for (const r of realized) next.delete(r.key)
    return next
}
