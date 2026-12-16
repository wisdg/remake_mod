import { getDefaultStore } from 'jotai'
import { chronicleAtom, fateHistoryAtom, gameStateAtom, logsAtom, profileAtom } from '@remake/hooks'
import { traceLogs } from './trace'

// 新标签页继承会话存储的副本。只有手动打开工坊时才传递当前处境。
export function openEvents(id?: number) {
    const store = getDefaultStore()
    const state = store.get(gameStateAtom)
    const profile = store.get(profileAtom)
    const key = 'remake:scene'
    try {
        if (state && profile) {
            const chapters = store.get(chronicleAtom)
            const trace = traceLogs(store.get(logsAtom), chapters, store.get(fateHistoryAtom))
            const origin = chapters[0]?.state ?? state
            sessionStorage.setItem(key, JSON.stringify({ state, profile, trace, origin }, (_, v) =>
                v instanceof Set ? { set: [...v] } : v instanceof Map ? { map: [...v] } : v))
        }
        window.open('./events.html' + (id ? '#' + id : ''), '_blank')
    } finally {
        sessionStorage.removeItem(key)
    }
}
