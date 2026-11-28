import { useCallback, useMemo } from 'react'
import { useAtomValue } from 'jotai'
import { useDestiny, useProfile, FateBudget } from '@remake/hooks'
import { foresee, condition, pick, next, pointKey, Force } from '@remake/core'
import type { Choice, GameState, Point } from '@remake/core'
import type { Talent } from '@remake/data'
import { prophecyAtom, consoleAtom } from '../state'

export const useProphecy = () => useAtomValue(prophecyAtom)
/** 指定命运（选分支）需开启控制台 */
export const useCheat = () => useAtomValue(consoleAtom)

/** 开出给定天赋盲盒的全部分支（以所有指定都成立为条件，与实际开盒的分布一致） */
export function usePickForesight(list: Iterable<Talent['id']>) {
    const [destiny] = useDestiny()
    return useMemo(() => condition(foresee(fate => pick(list, fate), { overrides: destiny, ...FateBudget.pick })), [list, destiny])
}

/** 不考虑任何指定时的盲盒分支：用作“原本可能开出什么”的全集 */
export function usePickBaseline(list: Iterable<Talent['id']>) {
    return useMemo(() => foresee(fate => pick(list, fate), FateBudget.pick), [list])
}

/** 从某一状态推进一年的全部分支 */
export function useYearForesight(state: GameState | null) {
    const [destiny] = useDestiny()
    const [profile] = useProfile()
    return useMemo(
        () =>
            state && state.life > 0
                ? condition(foresee(fate => next(state, profile, fate), { overrides: destiny, ...FateBudget.year }))
                : null,
        [state, profile, destiny],
    )
}

/** 指定 / 取消指定随机点 */
export function useDestine() {
    const [destiny, setDestiny] = useDestiny()
    const cheat = useCheat()
    /** 指定单个点；value 为 undefined 时取消 */
    const one = useCallback(
        (point: Point, value: unknown) => {
            if (!cheat) return
            const m = new Map(destiny)
            if (value === undefined) m.delete(pointKey(point))
            else m.set(pointKey(point), value)
            setDestiny(m)
        },
        [cheat, destiny, setDestiny],
    )
    /**
     * 指定一整条路径（选定某个未来）。
     * 路径中本就是强行指定的、或概率为 0 的选择（force）以强行指定写入。
     */
    const path = useCallback(
        (choices: (Pick<Choice, 'key' | 'value'> & { force?: boolean })[]) => {
            if (!cheat) return
            const m = new Map(destiny)
            for (const c of choices) m.set(c.key, c.force ? new Force(c.value) : c.value)
            setDestiny(m)
        },
        [cheat, destiny, setDestiny],
    )
    const clear = useCallback(() => cheat && setDestiny(new Map()), [cheat, setDestiny])
    return { cheat, destiny, one, path, clear }
}

export const percent = (p: number, exact = true) => {
    const v = p * 100
    const s = v >= 10 ? v.toFixed(1) : v >= 1 ? v.toFixed(2) : v >= 0.01 ? v.toFixed(3) : v > 0 ? '<0.01' : '0'
    return `${exact ? '' : '≈'}${s}%`
}
