import { useCallback } from 'react'
import { atom, useAtomValue, useSetAtom } from 'jotai'
import { configAtom, replacedAtom, modeAtom, Mode } from '.'
import type { Allocation } from '@remake/core'
import { keys, shuffle, zoneFit, random } from '@remake/vitex'
import type { RNG } from '@remake/vitex'

export type UserAllocation = Omit<Allocation, 'spirit'>
const init: UserAllocation = {
    charm: 0,
    intelligence: 0,
    strength: 0,
    money: 0,
}
export const baseAllocAtom = atom<UserAllocation>({ ...init })
export const allocAtom = atom<UserAllocation>({ ...init })

export const alloced = (alloc: UserAllocation) =>
    Object.values(alloc).reduce((a, b) => a + b, 0)

export const useAllocReset = () => {
    const setBaseAlloc = useSetAtom(baseAllocAtom)
    const setAlloc = useSetAtom(allocAtom)
    return useCallback(() => {
        setBaseAlloc({ ...init })
        setAlloc({ ...init })
    }, [setBaseAlloc, setAlloc])
}
export const useBaseAlloc = () => useAtomValue(baseAllocAtom)

/** 属性分配的规则：可分配的总点数、单项上限（页面与控制台共用） */
export const allocRulesAtom = atom(get => {
    const config = get(configAtom)
    if (!config) throw new Error('Game config is not set')
    const isClassic = get(modeAtom) === Mode.Classic
    const additional = get(replacedAtom)?.additionalPoints.points ?? 0
    const base = isClassic ? config.points : alloced(get(baseAllocAtom))
    const total = isClassic ? config.points + additional : additional
    const isPositive = total >= 0
    const limit = isClassic
        ? config.allocate
        : Math.min(Math.ceil(Math.abs(total) / 2), config.allocate) * (isPositive ? 1 : -1)
    return { isClassic, base, total, additional, limit, isPositive }
})
/** 剩余点数 */
export const leftPointsAtom = atom(get => {
    const rules = get(allocRulesAtom)
    const used = alloced(get(allocAtom))
    return { ...rules, left: rules.total - used, alloced: used }
})
/** 最终属性：基础（名人模式的固定值）+ 玩家分配 */
export const finalAllocAtom = atom(get => {
    const base = get(baseAllocAtom)
    const alloc = get(allocAtom)
    return {
        charm: base.charm + alloc.charm,
        intelligence: base.intelligence + alloc.intelligence,
        strength: base.strength + alloc.strength,
        money: base.money + alloc.money,
    }
})
/** 设置某项属性分配：自动夹到 [0, 单项上限] 与剩余点数之内，返回实际值 */
export const setAllocAtom = atom(null, (get, set, key: keyof UserAllocation, value: number) => {
    const { total, limit } = get(allocRulesAtom)
    const prev = get(allocAtom)
    const left = total - alloced(prev) + prev[key]
    const final = zoneFit(value, [0, zoneFit(left, [0, limit])])
    if (prev[key] !== final) set(allocAtom, { ...prev, [key]: final })
    return final
})
/** 强行设置某项属性分配：不受单项上限与剩余点数限制（控制台作弊用），返回设置的值 */
export const forceAllocAtom = atom(null, (get, set, key: keyof UserAllocation, value: number) => {
    set(allocAtom, { ...get(allocAtom), [key]: value })
    return value
})
/** 随机分配全部点数 */
export const randomAllocAtom = atom(null, (get, set, rng?: RNG) => {
    const { total, limit } = get(allocRulesAtom)
    const suffled = shuffle(keys(init), rng)
    let left = total
    const alloc = { ...init }
    while (suffled.length) {
        const key = suffled.pop()!
        const n = suffled.length
        const max = zoneFit(limit, [0, left])
        const min = zoneFit(left - n * limit, [0, limit])
        const value = random(max, min, rng)
        alloc[key] = value
        left -= value
    }
    set(allocAtom, alloc)
})
/** 清空玩家的分配 */
export const clearAllocAtom = atom(null, (_, set) => set(allocAtom, { ...init }))

export const useAlloc = () => {
    const base = useAtomValue(baseAllocAtom)
    const alloc = useAtomValue(allocAtom)
    const final = useAtomValue(finalAllocAtom)
    return { base, alloc, final }
}
export const usePoints = () => {
    const { base, total, additional } = useAtomValue(allocRulesAtom)
    return { base, total, additional }
}
export const useLeftPoints = () => useAtomValue(leftPointsAtom)
export const useAllocBefore = () => {
    const { total, limit, isPositive, isClassic } = useAtomValue(allocRulesAtom)
    return { total, limit, isPositive, isClassic }
}
export const useAllocator = () => {
    const alloc = useAlloc()
    const set = useSetAtom(setAllocAtom)
    const allocator = useCallback((key: keyof UserAllocation, value: number) => void set(key, value), [set])
    return [alloc, allocator] as const
}
export const usePointRandomizer = () => {
    const random = useSetAtom(randomAllocAtom)
    return useCallback((rng?: RNG) => random(rng), [random])
}
