import { useCallback, useState } from 'react'
import { atom, useSetAtom, useAtomValue, useAtom } from 'jotai'
import { useConfig, useProfile, useTalentReset, useAllocReset } from '.'
import { configAtom, profileAtom, replacedAtom, pickedAtom, finalAllocAtom, charaPickedAtom, charaPulledAtom } from '.'
import { RESET } from 'jotai/utils'
import { start, next, nextEventPoint, summary, end, pick, pointKey, unforce } from '@remake/core'
import type { GameState, Properties, NextResult } from '@remake/core'
import type { ProfileState, Realized } from '@remake/core'
import { destinedRun, fulfil } from '@remake/core'
import type { Talent } from '@remake/data'

export enum Step {
    Idle = 'idle',
    Mode = 'mode',
    Chara = 'chara',
    Pick = 'pick',
    Alloc = 'alloc',
    Play = 'play',
    Summary = 'summary',
    Achv = 'achv',
    Thanks = 'thanks',
}

export enum Mode {
    Classic = 'classic',
    Celebrity = 'celebrity',
}

export type Log = Omit<NextResult, 'state'> & {
    /** 即时插入的记录不推进日历。日志序号与年度不同才设置。 */
    turn?: number
    /** 年龄发生修正时记录结算值。即时事件的 age 沿用原有结算值，另记插入时的年龄。 */
    ageAfter?: number
    insertedAt?: number
    props: Omit<Properties, 'age'>
}

export const modeAtom = atom<Mode>(Mode.Classic)
export const stepAtom = atom<Step>(Step.Idle)
export const gameStateAtom = atom<GameState | null>(null)
export const logsAtom = atom<Log[]>([])
export const summaryAtom = atom(0)
/** 本局被指定的随机点结果：pointKey → 值；重开时清空 */
export const destinyAtom = atom<ReadonlyMap<string, unknown>>(new Map())
/** 本局实际发生的随机选择（开盲盒 + 逐年），重开时清空 */
export const fateHistoryAtom = atom<Realized[]>([])
/**
 * 随机点实际发生后：记入历史，并移除已过去的指定。
 * 开盲盒是本局第一批随机点，重新开盒时覆盖历史（mode = 'replace'）。
 */
export const realizeAtom = atom(null, (get, set, realized: Realized[], mode: 'append' | 'replace' = 'append') => {
    set(destinyAtom, fulfil(get(destinyAtom), realized))
    set(fateHistoryAtom, mode === 'replace' ? realized : [...get(fateHistoryAtom), ...realized])
})

/** 某一年开始前的快照：时间线的“存档点”，用于回到过去 */
export interface Chapter {
    logIndex: number
    state: GameState
    /** 这一年之前已发生的随机选择数（fateHistory 的长度） */
    history: number
}
export const chronicleAtom = atom<Chapter[]>([])

/**
 * 推进一年（以相关指定都成立为条件）：更新状态、日志、命运历史与时间线。
 * 页面与控制台共用；游戏逻辑出错时不改动任何状态。
 */
export const yearAtom = atom(null, (get, set) => {
    const state = get(gameStateAtom)
    if (!state) throw new Error('Game state is not available.')
    if (state.life <= 0) throw new Error('Game state is already ended.')
    const profile = get(profileAtom)
    if (!profile) throw new Error('Profile is not loaded')
    const done = live(state, profile, get(destinyAtom))
    const chapters = get(chronicleAtom)
    const logIndex = get(logsAtom).length
    if (logIndex !== chapters.length) done.log.turn = chapters.length
    set(chronicleAtom, [...chapters, { state, history: get(fateHistoryAtom).length, logIndex }])
    set(gameStateAtom, done.state)
    set(logsAtom, [...get(logsAtom), done.log])
    set(realizeAtom, done.realized)
    return done
})

/** 以当前的天赋与属性分配开始新人生（页面“开始新人生”与控制台共用） */
export const startAtom = atom(null, (get, set) => {
    const config = get(configAtom)
    const profile = get(profileAtom)
    const replaced = get(replacedAtom)
    if (!config || !profile || !replaced) throw new Error('Cannot start: config, profile or talents are missing.')
    const final = { ...get(finalAllocAtom), spirit: config.spirit }
    const result = start(profile, final, replaced.talents.talents)
    set(gameStateAtom, result.state)
    set(logsAtom, [])
    set(chronicleAtom, [])
    set(stepAtom, Step.Play)
    return result.achievements
})

/** 回到第 turn 年（从 0 起）开始之前：丢弃之后的时间线 */
export const rewindAtom = atom(null, (get, set, turn: number) => {
    const chapter = get(chronicleAtom)[turn]
    if (!chapter) throw new Error(`No such year: ${turn}`)
    set(gameStateAtom, chapter.state)
    set(logsAtom, get(logsAtom).slice(0, chapter.logIndex))
    set(fateHistoryAtom, get(fateHistoryAtom).slice(0, chapter.history))
    set(chronicleAtom, get(chronicleAtom).slice(0, turn))
})

/**
 * 随机点是否已经发生，发生在何时：'pick' 为开盲盒，数字为第几年（从 0 起），null 为尚未发生。
 */
export function whenHappened(key: string, history: Realized[], chronicle: Chapter[]): 'pick' | number | null {
    const j = history.findIndex(r => r.key === key)
    if (j < 0) return null
    let turn: number | 'pick' = 'pick'
    chronicle.forEach((c, i) => {
        if (c.history <= j) turn = i
    })
    return turn
}

export interface Rewrite {
    /** 回到的起点：'pick' 为重开盲盒，数字为第几年 */
    to: 'pick' | number
    /** 随后重新经历了几年 */
    replayed: number
    /** 改写后仍未按指定发生的点（指定不在可选范围内） */
    missed: string[]
    /** 新路径没有到达的目标。未命中或未到达时都保留原局。 */
    unreached?: string[]
}
/**
 * 改写过去：对已发生的随机点作出不同的指定时，回到它发生之前，按指定重新走过这段人生，
 * 一直走回原来的年数（中途死亡则止步）。尚未发生的点不受影响。
 * 无需改写（没有已发生且结果不同的点）时返回 null。
 */
export const rewriteAtom = atom(null, (get, set): Rewrite | null => {
    const pins = get(destinyAtom)
    const history = get(fateHistoryAtom)
    const chronicle = get(chronicleAtom)
    let to: 'pick' | number | null = null
    const redo: string[] = []
    for (const [key, pin] of pins) {
        const at = whenHappened(key, history, chronicle)
        if (at === null) continue
        if (history.find(r => r.key === key)?.value === unforce(pin)) continue
        redo.push(key)
        if (to === null || at === 'pick' || (to !== 'pick' && at < to)) to = at
    }
    if (to === null) return null
    // 在局部副本上重走。越界、无候选或目标落空时，不暴露半段新人生。
    const profile = get(profileAtom)
    if (!profile) throw new Error('Profile is not loaded')
    const checkpoint = to === 'pick' ? null : chronicle[to]!
    const chapters = chronicle.slice(0, to === 'pick' ? 0 : to)
    const logs = get(logsAtom).slice(0, checkpoint?.logIndex ?? 0)
    const choices = history.slice(0, checkpoint?.history ?? 0)
    let remaining = pins
    let state: GameState | null
    let opened: ReturnType<typeof openBoxes> | undefined
    if (checkpoint) state = checkpoint.state
    else {
        const config = get(configAtom)
        if (!config) throw new Error('Game config is not set')
        opened = openBoxes(get(pickedAtom), pins)
        remaining = fulfil(pins, opened.realized)
        choices.push(...opened.realized)
        // 在分配页重新开盒时还没有年初状态，也不能代替玩家提交分配。
        state = get(gameStateAtom) && start(profile, { ...get(finalAllocAtom), spirit: config.spirit }, opened.result.talents.talents).state
    }
    let replayed = 0
    while (state && state.life > 0 && chapters.length < chronicle.length) {
        const done = live(state, profile, remaining)
        if (logs.length !== chapters.length) done.log.turn = chapters.length
        chapters.push({ state, history: choices.length, logIndex: logs.length })
        logs.push(done.log)
        choices.push(...done.realized)
        remaining = fulfil(remaining, done.realized)
        state = done.state
        replayed++
    }
    const actual = new Map(choices.map(c => [c.key, c.value]))
    const missed = redo.filter(k => actual.has(k) && actual.get(k) !== unforce(pins.get(k)))
    const unreached = redo.filter(k => !actual.has(k))
    if (unreached.length) return { to, replayed, missed, unreached }
    if (missed.length) return { to, replayed, missed }
    if (opened) set(replacedAtom, opened.result)
    set(gameStateAtom, state)
    set(logsAtom, logs)
    set(chronicleAtom, chapters)
    set(fateHistoryAtom, choices)
    set(destinyAtom, remaining)
    if (state && (opened || get(stepAtom) === Step.Summary)) set(stepAtom, Step.Play)
    return { to, replayed, missed }
})

export const useStateReset = () => {
    const setGameState = useSetAtom(gameStateAtom)
    return useCallback(() => setGameState(null), [setGameState])
}
export const useLogsReset = () => {
    const setLogs = useSetAtom(logsAtom)
    return useCallback(() => setLogs([]), [setLogs])
}
export const useGameReset = () => {
    const resetTalent = useTalentReset()
    const resetAlloc = useAllocReset()
    const resetState = useStateReset()
    const resetLogs = useLogsReset()
    const setDestiny = useSetAtom(destinyAtom)
    const setHistory = useSetAtom(fateHistoryAtom)
    const setChronicle = useSetAtom(chronicleAtom)
    const setCharaPicked = useSetAtom(charaPickedAtom)
    const setCharaPulled = useSetAtom(charaPulledAtom)
    return useCallback(() => {
        resetTalent()
        resetAlloc()
        resetState()
        resetLogs()
        setDestiny(new Map())
        setHistory([])
        setChronicle([])
        setCharaPicked(null)
        setCharaPulled(RESET)
    }, [resetTalent, resetAlloc, resetState, resetLogs, setDestiny, setHistory, setChronicle, setCharaPicked, setCharaPulled])
}
export const useFateHistory = () => useAtomValue(fateHistoryAtom)
export const useRealize = () => useSetAtom(realizeAtom)
export const useDestiny = () => useAtom(destinyAtom)

/**
 * 推演上限（预言显示与实际执行共用，保证二者分布一致）：
 * 开盲盒很便宜；推进一年每分支约 0.3~2ms。
 */
export const FateBudget = {
    pick: { budget: 20000, samples: 4000 },
    year: { budget: 2000, samples: 600 },
} as const
/** 开盲盒只受盲盒指定约束 */
export const pickRelevant = (key: string) => key.startsWith('replace:')
/** 推进一年只受这一年的事件指定、以及所持天赋的随机属性指定约束 */
export const yearRelevant = (state: GameState) => (key: string) => {
    if (key === pointKey(nextEventPoint(state))) return true
    const [kind, talent] = key.split(':')
    return kind === 'property' && state.talents.has(Number(talent))
}
/** 在指定下开盲盒：以所有相关指定都成立为条件抽取结果 */
export function openBoxes(list: Iterable<Talent['id']>, destiny: ReadonlyMap<string, unknown>) {
    return destinedRun(fate => pick(list, fate), destiny, { relevant: pickRelevant, ...FateBudget.pick })
}

export const useMode = () => useAtomValue(modeAtom)
export const useIsClassic = () => useAtomValue(modeAtom) === Mode.Classic
export const useStep = () => useAtomValue(stepAtom)
export const useSetStep = () => useSetAtom(stepAtom)
export const useGameState = () => useAtomValue(gameStateAtom)
export const useSetGameState = () => useSetAtom(gameStateAtom)
export const useSummary = () => useAtomValue(summaryAtom)
export const useLogs = () => useAtomValue(logsAtom)

export const useRemake = () => {
    const { mode } = useConfig()
    const [{ times }] = useProfile()
    const setStep = useSetAtom(stepAtom)
    const reset = useGameReset()
    return useCallback(() => {
        reset()
        setStep(times < mode ? Step.Pick : Step.Mode)
    }, [mode, times, setStep, reset])
}

export const useModeChoose = () => {
    const setMode = useSetAtom(modeAtom)
    const setStep = useSetAtom(stepAtom)
    const choose = useCallback(
        (mode: Mode) => {
            setMode(mode)
            /* prettier-ignore */
            switch (mode) {
                case Mode.Classic: return setStep(Step.Pick)
                case Mode.Celebrity: return setStep(Step.Chara)
            }
        },
        [setMode, setStep],
    )
    return [Mode, choose] as const
}

export const useStart = () => useSetAtom(startAtom)
/** 推进一年（以相关指定都成立为条件）：返回新状态、日志与实际发生的随机选择（UI 与控制台共用） */
export function live(state: GameState, profile: ProfileState, destiny: ReadonlyMap<string, unknown> = new Map()) {
    const { result, realized } = destinedRun(fate => next(state, profile, fate), destiny, {
        relevant: yearRelevant(state),
        ...FateBudget.year,
    })
    const { state: s, ...rest } = result
    const { age, ...props } = s.props.current
    const log: Log = { ...rest, props }
    if (age !== rest.age) log.ageAfter = age
    return { state: s, log, achievements: rest.achievements, realized }
}

export const useNext = () => {
    const state = useAtomValue(gameStateAtom)
    const logs = useAtomValue(logsAtom)
    const year = useSetAtom(yearAtom)
    if (!state) throw new Error('Game state is not available.')
    const ended = state.life <= 0
    const nexter = useCallback(() => year().achievements, [year])
    return [{ logs, ended }, nexter] as const
}
export const useGotoSummary = () => {
    const [profile] = useProfile()
    const [state, setState] = useAtom(gameStateAtom)
    const setStep = useSetAtom(stepAtom)
    const setSummary = useSetAtom(summaryAtom)
    return useCallback(() => {
        if (!state) throw new Error('Game state is not available.')
        const result = summary(state, profile)
        setSummary(result.summary)
        setState(result.state)
        setStep(Step.Summary)
        return result.achievements
    }, [state, profile, setStep, setState, setSummary])
}

export const useEnd = () => {
    const { lock } = useConfig()
    const [profile, setProfile] = useProfile()
    const setStep = useSetAtom(stepAtom)
    const state = useAtomValue(gameStateAtom)
    const reset = useGameReset()
    const isClassic = useIsClassic()
    const [locked, setLocked] = useState<Set<Talent['id']>>(new Set())
    const picker = useCallback(
        (talent: Talent['id']) => {
            setLocked(prev => {
                if (!isClassic) return prev
                if (prev.has(talent)) {
                    const next = new Set(prev)
                    next.delete(talent)
                    return next
                }
                if (lock == 1) return new Set([talent])
                const next = new Set(prev)
                if (next.size >= lock) return prev
                next.add(talent)
                return next
            })
        },
        [lock, isClassic, setLocked],
    )
    const ender = useCallback(() => {
        if (!state)
            throw new Error('Game state is not available or already ended.')
        const l = isClassic
            ? locked.size > 0
                ? Array.from(locked)
                : undefined
            : profile.locked
        const result = end(state, profile, l)
        setStep(Step.Idle)
        setProfile(result.profile)
        reset()
        return result.achievements
    }, [state, profile, locked, isClassic, setStep, setProfile, reset])
    return [locked, picker, ender] as const
}

export const useGoHome = () => {
    const setStep = useSetAtom(stepAtom)
    return useCallback(() => setStep(Step.Idle), [setStep])
}

export const useGoThanks = () => {
    const setStep = useSetAtom(stepAtom)
    return useCallback(() => setStep(Step.Thanks), [setStep])
}

export const useFeatures = () => {
    const { features } = useConfig()
    const [{ times }] = useProfile()
    return times >= features
}
