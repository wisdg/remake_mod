import { achievements, talents } from '@remake/data'
import { parseAtom, type Expr } from '../src/mod/codex'
import { expression, names, terms, type Catalog } from './model'

export type Finding = '入口' | '时序' | '条件' | '分支' | '权重' | '差异'
export type Reference = { kind: string; id: number; title: string; link: boolean }

const parsed = new Map<string, Expr>()
function read(s: string) {
    if (!parsed.has(s)) parsed.set(s, expression(s))
    return parsed.get(s)!
}
export function atomIDs(s: string) {
    const a = parseAtom(s)!
    return [a.value].flat()
}

function signature(node: Expr): string {
    if (typeof node !== 'string') return '(' + node.items.map(signature).sort().join(node.op) + ')'
    const { key, op, value } = parseAtom(node)!
    return key + op + (Array.isArray(value) ? JSON.stringify([...new Set(value)].sort()) : value)
}

export function audit({ events, ages }: Catalog) {
    const issues = new Map<number, { kind: Finding; note: string }[]>()
    const incoming = new Map<number, Reference[]>()
    const reads = new Map<number, Map<number, Set<string>>>()
    const agesOf = new Map<number, Set<number>>()
    const parents = new Map<number, { id: number; condition: string }[]>()
    const peers = new Map<string, Set<number>>()
    const includes = new Map<number, string[]>()
    const excludes = new Map<number, Set<number>>()
    function warn(id: number, kind: Finding, note: string) {
        const list = issues.get(id) ?? []
        if (!list.some(i => i.note === note)) list.push({ kind, note })
        issues.set(id, list)
    }
    function refer(to: number, id: number, kind: string, title: string, link = true) {
        const list = incoming.get(to) ?? []
        if (!list.some(r => r.kind === kind && r.id === id)) list.push({ id, kind, title, link })
        incoming.set(to, list)
    }
    function collect(s: string | undefined, id: number, kind: string, title: string, link = true) {
        const groups: string[] = []
        if (!s) return groups
        for (const part of terms(read(s))) {
            const a = parseAtom(part)!
            const ids = atomIDs(part)
            if (link && new Set(ids).size !== ids.length)
                warn(id, '条件', `${kind}中的「${names[a.key]}」重复引用 #${[...new Set(ids.filter((v, i) => ids.indexOf(v) !== i))].join('、#')}`)
            if (a.key !== 'EVT' && a.key !== 'AEVT') continue
            if (link) {
                const links = reads.get(id) ?? new Map<number, Set<string>>()
                for (const n of ids) {
                    const roles = links.get(n) ?? new Set<string>()
                    roles.add(kind + ' · ' + (a.key === 'EVT' ? '本局' : '历史') + (['?', '='].includes(a.op) ? '有' : '无'))
                    links.set(n, roles)
                }
                reads.set(id, links)
            }
            for (const target of ids) if (target !== id) refer(target, id, kind, title, link)
            if (a.key !== 'EVT' || !['?', '='].includes(a.op)) continue
            if (kind === '准入') {
                const key = [...new Set(ids)].sort((a, b) => a - b).join(',')
                const set = peers.get(key) ?? new Set()
                set.add(id)
                peers.set(key, set)
                groups.push(key)
            }
            if (kind === '排除') for (const target of ids) excludes.get(id)!.add(target)
        }
        return groups
    }
    const repeats = new Map<number, number[]>()
    for (const { age, event } of ages.values()) {
        for (const level of event) {
            const seen = new Set<number>()
            for (const [id] of level) {
                const set = agesOf.get(id) ?? new Set()
                set.add(age)
                agesOf.set(id, set)
                if (seen.has(id)) {
                    const list = repeats.get(id) ?? []
                    list.push(age)
                    repeats.set(id, list)
                }
                seen.add(id)
            }
        }
    }
    for (const [id, list] of repeats) warn(id, '权重', `${[...new Set(list)].join('、')} 岁同层重复放入，权重会累加`)
    for (const e of events.values()) {
        const id = e.id
        excludes.set(id, new Set())
        includes.set(id, collect(e.include, id, '准入', e.event))
        collect(e.exclude, id, '排除', e.event)
        if (e.NoRandom && agesOf.has(id)) warn(id, '入口', '禁止随机抽取，年龄池条目不会生效')
        const seen = new Set<string>()
        for (const [i, b] of (e.branch ?? []).entries()) {
            const list = parents.get(b.event) ?? []
            list.push({ id, condition: b.condition })
            parents.set(b.event, list)
            refer(b.event, id, '分支入口', e.event)
            collect(b.condition, id, '分支条件', e.event)
            if (b.condition) {
                const key = signature(read(b.condition))
                if (seen.has(key)) warn(id, '分支', `第 ${i + 1} 条与前面的分支条件相同，无法先命中`)
                seen.add(key)
            }
        }
    }
    for (const a of achievements.values()) collect(a.condition, a.id, '成就', a.name, false)
    for (const t of talents.values()) collect(t.condition, t.id, '天赋', t.name, false)

    // 仅检查必要的正向经历。忽略年龄顺序、数值、排除与竞争，不能据此保证实际可达。
    const reached = new Set<number>()
    function possible(node: Expr, seen: ReadonlySet<number> | ReadonlyMap<number, number> = reached): boolean {
        if (typeof node !== 'string') return node.op === '&' ? node.items.every(n => possible(n, seen)) : node.items.some(n => possible(n, seen))
        const a = parseAtom(node)!
        return a.key !== 'EVT' || !['?', '='].includes(a.op) || atomIDs(node).some(n => seen.has(n))
    }
    for (let changed = true; changed;) {
        changed = false
        for (const e of events.values()) {
            if (reached.has(e.id)) continue
            if ((!e.NoRandom && agesOf.has(e.id) && (!e.include || possible(read(e.include)))) ||
                parents.get(e.id)?.some(p => reached.has(p.id) && possible(read(p.condition)))) {
                reached.add(e.id)
                changed = true
            }
        }
    }
    // 再按年龄扫描。同年主事件只能抽一个，先筛完本年的候选，再将其和潜在分支加入经历。
    // 保守地放宽所有分支条件，避免把同年刚写入的父事件或兄弟路径当成硬性障碍。
    const earliest = new Map<number, number>()
    for (const { age, event } of [...ages.values()].sort((a, b) => a.age - b.age)) {
        const pending = new Set<number>()
        for (const layer of event) for (const [id] of layer) {
            if (earliest.has(id)) continue
            const e = events.get(id)!
            if (!e.NoRandom && (!e.include || possible(read(e.include), earliest))) pending.add(id)
        }
        for (const id of pending) {
            earliest.set(id, age)
            for (const b of events.get(id)?.branch ?? []) {
                if (!earliest.has(b.event) && events.has(b.event)) pending.add(b.event)
            }
        }
    }
    for (const e of events.values()) {
        if (!reached.has(e.id)) warn(e.id, '入口', '缺少自然入口，或必要前置没有可达来源')
        else if (!earliest.has(e.id)) {
            const last = Math.max(...(agesOf.get(e.id) ?? []))
            const late = (includes.get(e.id) ?? []).flatMap(key => key.split(',').map(Number))
                .filter(id => earliest.has(id) && earliest.get(id)! >= last)
            const detail = Number.isFinite(last) && late.length
                ? '最后入池 ' + last + ' 岁，' + [...new Set(late)].slice(0, 3).map(id => '#' + id + ' 最早 ' + earliest.get(id) + ' 岁').join('、') + '。'
                : ''
            warn(e.id, '时序', detail + '按年龄递增无法满足前置，请检查倒流或转世路径')
        }
        for (const other of excludes.get(e.id)!) {
            const peer = events.get(other)
            if (peer && e.include && peer.include && e.exclude && peer.exclude && other !== e.id && !excludes.get(e.id)!.has(e.id)
                && signature(read(e.include)) === signature(read(peer.include)) && signature(read(e.exclude)) === signature(read(peer.exclude)))
                warn(e.id, '差异', `与 #${other} 使用相同的准入和排除条件，排除列表只提到对方，未提到自身`)
        }
    }
    function related(id: number) {
        const groups = (includes.get(id) ?? []).map(key => peers.get(key)!).filter(group => group.size > 1)
        const ids = [...new Set(groups.flatMap(g => [...g]))]
        const counts = new Map<number, number>()
        for (const n of ids) for (const x of excludes.get(n)!) {
            if (!ids.includes(x)) counts.set(x, (counts.get(x) ?? 0) + 1)
        }
        return { ids, excludes, common: [...counts].filter(([, n]) => n >= 2 && n < ids.length).sort((a, b) => b[1] - a[1]) }
    }
    return { issues, incoming, reads, agesOf, earliest, related }
}

export function addExclusion(current: string | undefined, target: number) {
    const term = `EVT?[${target}]`
    return current ? `(${current})|${term}` : term
}
