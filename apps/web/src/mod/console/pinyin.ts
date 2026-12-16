/**
 * 拼音搜索（参照 Minecraft 的“通用拼音搜索”）：补全时可以用拼音找中文名，免去切换输入法。
 *   ym → 页面     yemian → 页面     ymian → 页面     zhongw → 中文（全拼与首字母可混写）
 * 多音字取全部读音（重 = zhong / chong）；ü 可写 v 或 u（吕 = lv / lu）。
 * 只用于补全的筛选与排序，不影响命令的解析：采纳补全后插入的仍是原文。
 */
import { pinyin } from 'pinyin-pro'

const Han = /[㐀-䶿一-鿿]/
const cache = new Map<string, string[]>()

/** 一个汉字的所有读音（无声调） */
function readings(c: string): string[] {
    if (!Han.test(c)) return []
    let r = cache.get(c)
    if (!r) {
        const all = pinyin(c, { toneType: 'none', type: 'array', multiple: true }) as unknown as string[]
        r = [...new Set(all.flatMap(s => (s.includes('ü') ? [s.replaceAll('ü', 'v'), s.replaceAll('ü', 'u')] : [s])))]
        cache.set(c, r)
    }
    return r
}
/** 一个音节在查询里可以怎么写：全拼、声母（zh/ch/sh 或首字母） */
const chunks = (r: string) => (/^[zcs]h/.test(r) ? [r, r.slice(0, 2), r[0]!] : [r, r[0]!])

/** 查询是否能（从 start 起）对上 text：每个汉字用全拼、声母之一，最后一个字允许只写音节的前缀 */
function spells(q: string, text: string, start: number): boolean {
    const dead = new Set<number>()
    const go = (qi: number, ni: number): boolean => {
        if (qi === q.length) return true
        if (ni >= text.length) return false
        const key = qi * (text.length + 1) + ni
        if (dead.has(key)) return false
        const c = text[ni]!
        if (c.toLowerCase() === q[qi] && go(qi + 1, ni + 1)) return true
        for (const r of readings(c)) {
            for (const ch of chunks(r)) if (q.startsWith(ch, qi) && go(qi + ch.length, ni + 1)) return true
            if (r.startsWith(q.slice(qi))) return true
        }
        dead.add(key)
        return false
    }
    return go(0, start)
}

/**
 * 查询与文本的匹配程度：0 字面前缀 · 1 字面子串 · 2 拼音前缀 · 3 拼音子串 · -1 不匹配。
 * 查询含汉字或符号时只做字面匹配。
 */
export function rank(query: string, text: string): number {
    const q = query.toLowerCase().replace(/[\s']/g, '')
    if (!q) return 0
    const t = text.toLowerCase().replace(/[\s']/g, '')
    if (t.startsWith(q)) return 0
    if (t.includes(q)) return 1
    if (!/^[a-z0-9]+$/.test(q) || !Han.test(t)) return -1
    for (let s = 0; s < t.length; s++) if (Han.test(t[s]!) && spells(q, t, s)) return s === 0 ? 2 : 3
    return -1
}

/** 一组文本中最好的匹配程度 */
export const bestRank = (query: string, texts: string[]) => texts.reduce((best, t) => {
    const r = rank(query, t)
    return r >= 0 && (best < 0 || r < best) ? r : best
}, -1)
