import { talents, achievements, events, characters } from '@remake/data'
import type { ArgumentType, SuggestionsBuilder } from './brigadier'
import { quote } from './brigadier'
import { rank, bestRank } from './pinyin'

export function integer(min = Number.MIN_SAFE_INTEGER, max = Number.MAX_SAFE_INTEGER): ArgumentType<number> {
    return {
        parse(reader) {
            const start = reader.cursor
            const n = reader.readInt()
            if (n < min) throw reader.error(`不能小于 ${min}`, start)
            if (n > max) throw reader.error(`不能大于 ${max}`, start)
            return n
        },
    }
}

/** 吃掉剩余全部输入 */
export function greedy(hint?: string): ArgumentType<string> {
    return {
        parse(reader) {
            const start = reader.cursor
            const s = reader.readGreedy()
            if (!s.trim()) throw reader.error('不能为空', start)
            return s
        },
        suggest: hint ? b => void (b.remaining || b.suggest(hint)) : undefined,
    }
}

export interface Choice<T> {
    value: T
    /** 补全插入的文本，也是首选写法 */
    text: string
    aliases?: string[]
    tooltip?: string
}

/** 枚举：可用 text 或任一别名，补全时也按别名/说明匹配 */
export function choice<T>(kind: string, options: Choice<T>[] | (() => Choice<T>[])): ArgumentType<T> {
    const all = () => (typeof options === 'function' ? options() : options)
    return {
        parse(reader) {
            const start = reader.cursor
            const token = reader.readString()
            const lower = token.toLowerCase()
            const hit = all().find(o => o.text === token || o.aliases?.some(a => a.toLowerCase() === lower))
            if (!hit) throw reader.error(token ? `未知${kind}: ${token}` : `应为${kind}`, start)
            return hit.value
        },
        suggest(b) {
            // 按名称、别名、说明匹配（含拼音），名称与别名的命中排在说明之前
            const q = b.remaining
            const ranked = all()
                .map(o => [bestRank(q, [o.text, ...(o.aliases ?? [])]), bestRank(q, [o.tooltip ?? '']), o] as const)
                .filter(([a, t]) => a >= 0 || t >= 0)
                .sort((x, y) => (x[0] < 0 ? 9 : x[0]) - (y[0] < 0 ? 9 : y[0]))
            for (const [, , o] of ranked) {
                const alias = o.aliases?.length ? ` (${o.aliases.join(' ')})` : ''
                b.suggest(o.text, { tooltip: (o.tooltip ?? '') + alias })
            }
        },
    }
}

/** 可按名称引用的数据目录 */
interface Catalog<T> {
    kind: string
    items: Map<number, T>
    name?: (t: T) => string
    detail: (t: T) => string
    grade: (t: T) => number
}

/** 参数结果：数据 id */
function reference<T>(c: Catalog<T>): ArgumentType<number> {
    const list = [...c.items.entries()]
    const byName = c.name ? Map.groupBy(list, ([, t]) => c.name!(t)) : new Map<string, [number, T][]>()
    const insertText = (id: number, t: T) => {
        if (!c.name) return String(id)
        const name = c.name(t)
        return byName.get(name)!.length === 1 ? quote(name) : String(id)
    }
    return {
        parse(reader) {
            const start = reader.cursor
            if (/\d/.test(reader.peek())) {
                const id = reader.readInt()
                if (!c.items.has(id)) throw reader.error(`不存在的${c.kind} #${id}`, start)
                return id
            }
            const token = reader.readString()
            if (!token) throw reader.error(`应为${c.kind}`, start)
            const exact = byName.get(token)
            if (exact?.length === 1) return exact[0]![0]
            if (exact && exact.length > 1)
                throw reader.error(`“${token}”对应多个${c.kind}（${exact.map(([id]) => id).join('、')}），请用 id`, start)
            if (!c.name) {
                // 无名称的数据（事件）：按文本唯一匹配
                const hits = list.filter(([, t]) => c.detail(t).includes(token))
                if (hits.length === 1) return hits[0]![0]
                if (hits.length > 1) throw reader.error(`“${token}”匹配 ${hits.length} 个${c.kind}，请从补全中选择`, start)
            }
            throw reader.error(`未知${c.kind}: ${token}`, start)
        },
        suggest(b: SuggestionsBuilder) {
            const q = b.remaining.replace(/^["']/, '')
            const ranked: [number, number, T][] = []
            for (const [id, t] of list) {
                // 名称：字面前缀 0 / 字面子串 1 / 拼音 2~3；其后 id 前缀、说明文字。事件没有名称，按文本匹配（拼音需 3 个字母以上，免得太杂）
                const byName = c.name ? rank(q, c.name(t)) : q.length >= 3 ? rank(q, c.detail(t)) : -1
                const score = !q
                    ? 0
                    : byName >= 0
                      ? byName
                      : String(id).startsWith(q)
                        ? 4
                        : c.detail(t).toLowerCase().includes(q.toLowerCase())
                          ? 5
                          : -1
                if (score >= 0) ranked.push([score, id, t])
            }
            ranked.sort((a, b) => a[0] - b[0] || a[1] - b[1])
            for (const [, id, t] of ranked.slice(0, 200)) {
                const tooltip = c.name ? `#${id} ${c.detail(t)}` : `${c.detail(t)}`
                b.suggest(insertText(id, t), { tooltip, grade: c.grade(t) })
            }
        },
    }
}

export const talent = () =>
    reference({
        kind: '天赋',
        items: talents,
        name: t => t.name,
        detail: t => t.description,
        grade: t => t.grade,
    })

export const achievement = () =>
    reference({
        kind: '成就',
        items: achievements,
        name: a => a.name,
        detail: a => a.description,
        grade: a => a.grade,
    })

export const event = () =>
    reference({
        kind: '事件',
        items: events,
        detail: e => e.event,
        grade: e => e.grade ?? 0,
    })

export const UniqueName = '独一无二的我'
/** 名人模式的角色：数据里的名人（按名称），或唯一角色 */
export function chara(): ArgumentType<number | 'unique'> {
    const named = reference({
        kind: '名人',
        items: characters,
        name: c => c.name,
        detail: c => `${c.talent.length} 个天赋`,
        grade: () => 0,
    })
    const isUnique = (t: string) => t === UniqueName || t === 'unique'
    return {
        parse(reader) {
            if (isUnique(reader.clone().readString())) {
                reader.readString()
                return 'unique'
            }
            return named.parse(reader)
        },
        suggest(b) {
            if (UniqueName.includes(b.remaining) || 'unique'.includes(b.remainingLower)) b.suggest(UniqueName, { tooltip: '唯一角色（unique generate 生成）' })
            named.suggest?.(b)
        },
    }
}
