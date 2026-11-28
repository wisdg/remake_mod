import { useCallback } from 'react'
import { atom, useAtom, useAtomValue, useSetAtom } from 'jotai'
import { atomWithDefault } from 'jotai/utils'
import { pickedAtom, replacedAtom, baseAllocAtom, destinyAtom, realizeAtom, openBoxes } from '.'
import { configAtom, stepAtom, Step, useConfig } from '.'

import { uniqueGenerate, startUnique, startChara } from '@remake/core'
import { pullChara } from '@remake/core'
import type { BaseChara, PullCharaTms } from '@remake/core'
import type { Character } from '@remake/data'
import type { RNG } from '@remake/vitex'

export const uniqueAtom = atom<BaseChara | null>(null)
export const timesAtom = atom<PullCharaTms | undefined>(undefined)

export const useUnique = () => useAtomValue(uniqueAtom)
export const useUniqueInject = () => {
    const setUnique = useSetAtom(uniqueAtom)
    return useCallback((unique: BaseChara) => setUnique(unique), [setUnique])
}

export const useUniqueGenerator = () => {
    const { config } = useConfig().unique
    const [unique, setUnique] = useAtom(uniqueAtom)
    const generator = useCallback(
        (rng?: RNG) => {
            if (unique) return unique
            const generated = uniqueGenerate(config, rng)
            setUnique(generated)
            return generated
        },
        [config, unique, setUnique],
    )
    return [unique, generator] as const
}

export interface PullCharaResult {
    characters: Character['id'][]
    unique: boolean
}
/** 名人页的候选。首次读取时抽取；“都不是”重抽；开新局时重置 */
export const charaPulledAtom = atomWithDefault<PullCharaResult>(get => {
    const config = get(configAtom)
    if (!config) throw new Error('Game config is not set')
    return { characters: pullChara(config.chara, get(timesAtom)).characters, unique: !!get(uniqueAtom) }
})
/** 名人页当前选中的角色 */
export const charaPickedAtom = atom<CharaPick | null>(null)

/** “都不是”：重新抽取候选 */
export const pullCharaAtom = atom(null, (get, set, rng?: RNG) => {
    const config = get(configAtom)
    if (!config) throw new Error('Game config is not set')
    const result = pullChara(config.chara, get(timesAtom), rng)
    set(timesAtom, result.times)
    set(charaPulledAtom, {
        characters: result.characters,
        unique: !!get(uniqueAtom) || result.times?.times >= config.unique.limit * config.chara.count,
    })
})
/** 生成唯一角色（已生成则沿用） */
export const generateUniqueAtom = atom(null, (get, set, rng?: RNG) => {
    const config = get(configAtom)
    if (!config) throw new Error('Game config is not set')
    const unique = get(uniqueAtom)
    if (unique) return unique
    const generated = uniqueGenerate(config.unique.config, rng)
    set(uniqueAtom, generated)
    return generated
})
/** 以选中的名人（或唯一角色）进入属性分配 */
export const submitCharaAtom = atom(null, (get, set, picked: CharaPick | null = get(charaPickedAtom)) => {
    if (!picked) throw new Error('请先选择角色')
    const unique = get(uniqueAtom)
    let result
    if (picked.type === 'unique') {
        if (!unique) throw new Error('请先生成唯一角色')
        result = startUnique(unique)
    } else result = startChara(picked.id)
    set(pickedAtom, new Set(result.talents))
    const opened = openBoxes(result.talents, get(destinyAtom))
    set(replacedAtom, opened.result)
    set(realizeAtom, opened.realized, 'replace')
    set(baseAllocAtom, result.allocation)
    set(stepAtom, Step.Alloc)
})

export const useCharaPuller = (rng?: RNG) => {
    const pulled = useAtomValue(charaPulledAtom)
    const pull = useSetAtom(pullCharaAtom)
    const puller = useCallback(() => pull(rng), [pull, rng])
    return [pulled, puller] as const
}

export type PickUnique = { type: 'unique'; id?: never }
export type PickCharacter = {
    type: 'character'
    id: Character['id']
}
export type CharaPick = PickUnique | PickCharacter
export const useCharaPicker = () => {
    const [picked, setPicked] = useAtom(charaPickedAtom)
    const chara = useCallback((id: Character['id']) => setPicked({ type: 'character', id }), [setPicked])
    const uni = useCallback(() => setPicked({ type: 'unique' }), [setPicked])
    return [picked, { chara, unique: uni }] as const
}

export const useCharaSubmit = () => useSetAtom(submitCharaAtom)

export { charaPropToBaseAlloc as convertProps } from '@remake/core'
