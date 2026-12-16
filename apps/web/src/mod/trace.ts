import type { GameState, Properties, Realized, Scene } from '@remake/core'
import type { Chapter, Log } from '@remake/hooks'

/** 一条发生记录。即时事件和分支沿用所属列，不单独推进实际年龄。 */
export interface Occurrence {
    actual: number
    entry: number
    after: number
    events: number[]
    instant?: boolean
    rolls?: Pick<Realized, 'key' | 'value'>[]
    props?: Properties
    achievements?: number[]
    life?: number
}

export type TracedScene = Scene & { trace?: Occurrence[]; origin?: GameState; detached?: string }

export function traceLogs(logs: Log[], chapters: Chapter[] = [], history: Realized[] = []): Occurrence[] {
    let actual = -1
    return logs.map(log => {
        const instant = log.insertedAt !== undefined
        if (!instant) actual++
        const after = log.ageAfter ?? log.age
        const chapter = chapters[actual]
        const rolls = !instant && chapter ? history.slice(chapter.history, chapters[actual + 1]?.history)
            .filter(c => c.point.kind === 'property').map(({ key, value }) => ({ key, value })) : []
        return { actual, entry: log.insertedAt ?? log.age, after, events: log.events, instant, rolls,
            props: { ...log.props, age: after }, achievements: log.achievements }
    })
}
