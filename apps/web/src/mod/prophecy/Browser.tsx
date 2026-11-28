import { useMemo } from 'react'
import { atom, useAtom } from 'jotai'
import { useProfile, useFateHistory, FateBudget } from '@remake/hooks'
import { foresee, condition, next, nextEventPoint, pointKey, Force } from '@remake/core'
import type { Branch, Choice, Foresight, GameState, NextResult, PickResult, ProfileState } from '@remake/core'
import { talents, events, achievements, ages } from '@remake/data'
import { properties } from '@remake/data/etc/display'
import { useDestine, percent } from '.'
import Crumbs, { type Segment } from './Crumbs'
import { showImpossibleAtom } from '../state'

/**
 * 命运浏览器：一次只看一层分支，逐层进入，顶部面包屑记录所走的路径。
 * 节点 id 为“自开局起的完整选择路径”，因此游戏前进后，查看位置随现实前进。
 */

interface Trie {
    choice?: Choice
    p: number
    natural: number
    children: Map<string, Trie>
    branch?: Branch<unknown>
    ghost?: boolean
}

function buildTrie(f: Foresight<unknown>): Trie {
    const root: Trie = { p: 0, natural: 1, children: new Map() }
    for (const b of f.branches) {
        root.p += b.p
        let node = root
        for (const c of b.path) {
            const k = segment(c)
            let child = node.children.get(k)
            if (!child) {
                const natural = c.alternatives.find(([v]) => v === c.value)?.[1] ?? (c.forced === 'force' ? 0 : c.p)
                child = { choice: c, p: 0, natural, children: new Map() }
                node.children.set(k, child)
                // 被指定的点：保留未走的自然分支以示概率
                if (pinned(c))
                    for (const [v, ap] of c.alternatives) {
                        if (v === c.value) continue
                        const gc: Choice = { ...c, value: v, p: ap, forced: 'no' }
                        node.children.set(segment(gc), { choice: gc, p: 0, natural: ap, children: new Map(), ghost: true })
                    }
            }
            child.p += b.p
            node = child
        }
        node.branch = b
    }
    return root
}

/** 该选择是被指定的（普通指定或强行指定） */
const pinned = (c: Choice) => c.forced === 'yes' || c.forced === 'force'
const segment = (c: { key: string; value: unknown }) => `${c.key}=${String(c.value)}`
const childId = (parent: string, c: Choice) => (parent ? `${parent}/${segment(c)}` : segment(c))
const within = (id: string, root: string) => (root ? id.startsWith(root + '/') : id !== '')

type Kind = 'pick' | 'year'
interface Node {
    id: string
    choice: Choice
    /** 条件概率（被指定/被跳过时为自然概率） */
    cond: number
    /** 自“现在”起的绝对概率 */
    abs: number
    trie: Trie
    kind: Kind
    /** 该节点所在年份开始时的状态 */
    from?: GameState
    exact: boolean
}
/** 本年概率为 0、不会被抽到的事件 */
interface Hidden {
    id: number
    level: number
    weight: number
    why: string
}
interface Level {
    title: string
    nodes: Node[]
    exact: boolean
    /** 事件层：概率为 0 的事件（开关打开时显示） */
    hidden?: { key: string; list: Hidden[] }
    /** 没有任何可选分支时，走到这里游戏逻辑抛出的错误 */
    error?: unknown
    /** 本层所在年份开始时的状态 */
    from?: GameState
}

/** 某年事件表里、却不会被抽到的事件：别的层在抽，或条件不满足 */
function hiddenEvents(from: GameState, shown: Set<unknown>) {
    const point = nextEventPoint(from)
    const levels = ages.get(point.age)?.event ?? []
    const active = levels.findIndex(l => l.some(([e]) => shown.has(e)))
    const seen = new Set<number>()
    const list: Hidden[] = []
    levels.forEach((l, i) =>
        l.forEach(([id, weight]) => {
            if (shown.has(id) || seen.has(id)) return
            seen.add(id)
            const why = active < 0 ? '本年没有可抽取的事件' : i === active ? '条件不满足' : `本年由第 ${active + 1} 层抽取`
            list.push({ id, level: i + 1, weight, why })
        }),
    )
    return { key: pointKey(point), list }
}

function level(parentId: string, trie: Trie, parentAbs: number, kind: Kind, exact: boolean, from?: GameState): Level {
    const nodes = [...trie.children.values()]
        .map(t => {
            const forced = pinned(t.choice!)
            const actual = trie.p > 0 ? t.p / trie.p : 0
            return {
                id: childId(parentId, t.choice!),
                choice: t.choice!,
                cond: t.ghost || forced ? t.natural : actual,
                abs: t.ghost ? 0 : parentAbs * actual,
                trie: t,
                kind,
                from,
                exact,
            }
        })
        .sort((a, b) => b.abs - a.abs || b.cond - a.cond)
    const first = nodes[0]?.choice.point
    const hidden =
        kind === 'year' && from && from.life > 0 && (first ? first.kind === 'event' : true)
            ? hiddenEvents(from, new Set(nodes.map(n => n.choice.value)))
            : undefined
    const title =
        kind === 'pick'
            ? '开启天赋盲盒'
            : `${(from?.props.current.age ?? -1) + 1} 岁 · ${first?.kind === 'property' ? '随机属性' : '事件'}`
    return { title, nodes, exact, hidden, from, error: nodes.length ? undefined : trie.branch?.error }
}

const alive = (n: Node) => {
    const r = n.trie.branch?.result as NextResult | undefined
    return n.kind === 'year' && !n.trie.ghost && !!r && r.state.life > 0
}
const canEnter = (n: Node) => !n.trie.ghost && (n.trie.children.size > 0 || alive(n))

const T = ({ id }: { id: number }) => (
    <span className={`grade-${talents.get(id)?.grade ?? 0} graded`}>{talents.get(id)?.name ?? `#${id}`}</span>
)
const E = ({ id }: { id: number }) => (
    <span className={`grade-${events.get(id)?.grade ?? 0} graded`}>{events.get(id)?.event ?? `#${id}`}</span>
)
const A = ({ id }: { id: number }) => (
    <span className={`grade-${achievements.get(id)?.grade ?? 0} graded`}>{achievements.get(id)?.name ?? `#${id}`}</span>
)

function choiceText(c: Choice) {
    switch (c.point.kind) {
        case 'replace':
            return (
                <>
                    <T id={c.point.talent} /> → <T id={c.value as number} />
                </>
            )
        case 'property':
            return (
                <>
                    <T id={c.point.talent} /> → {properties[c.value as keyof typeof properties]}+
                    {talents.get(c.point.talent)?.effect?.RND ?? 0}
                </>
            )
        case 'event':
            return <E id={c.value as number} />
    }
}
/**
 * 面包屑分段：同一年的随机点（随机属性 + 事件）合为一段，概率为该年结果的条件概率；
 * 盲盒每一步各为一段。
 */
function segmentsOf(crumbs: Node[]): Segment[] {
    const groups: Node[][] = []
    for (const n of crumbs) {
        const last = groups.at(-1)
        if (last && n.kind === 'year' && last[0]!.kind === 'year' && last[0]!.from === n.from) last.push(n)
        else groups.push([n])
    }
    let end = 0
    return groups.map(g => {
        end += g.length
        const ids = crumbs.slice(0, end).map(c => c.id)
        const tail = g.at(-1)!
        const exact = g.every(n => n.exact)
        const p = g.reduce((acc, n) => acc * n.cond, 1)
        let head: string | undefined
        let text: string
        if (tail.kind === 'pick') {
            const c = tail.choice
            text = `${talents.get((c.point as { talent: number }).talent)?.name} → ${talents.get(c.value as number)?.name}`
        } else {
            head = `${(tail.from?.props.current.age ?? -1) + 1}岁`
            const props = g
                .filter(n => n.choice.point.kind === 'property')
                .map(n => `${properties[n.choice.value as keyof typeof properties]}+${talents.get((n.choice.point as { talent: number }).talent)?.effect?.RND ?? 0}`)
            const ev = g.find(n => n.choice.point.kind === 'event')
            text = [ev ? (events.get(ev.choice.value as number)?.event ?? '') : '', ...props].filter(Boolean).join(' · ') + (ev ? '' : ' …')
        }
        return {
            key: tail.id,
            ids,
            head,
            text,
            p: percent(p, exact),
            title: `${head ? head + ' ' : ''}${text}\n条件 ${percent(p, exact)} · 累计 ${percent(tail.abs, exact)}`,
        }
    })
}

export const errorText = (e: unknown) =>
    `⚠ 走到此分支游戏会报错：${(e as Error)?.message ?? e}（事件表未覆盖此状态，参见 packages/data/BUGS.md）`

const Props = ['charm', 'intelligence', 'strength', 'money', 'spirit'] as const
function detail(b: Branch<unknown> | undefined, kind: Kind, from: GameState | undefined, picked?: Set<number>) {
    if (!b) return null
    if (b.error) return <span className="warn">{errorText(b.error)}</span>
    if (kind === 'pick') {
        const r = b.result as PickResult
        return (
            <>
                最终获得
                {[...r.talents.talents]
                    .filter(t => !picked?.has(t))
                    .map(t => (
                        <T key={t} id={t} />
                    ))}
            </>
        )
    }
    const r = b.result as NextResult
    from = from!
    const now = r.state.props.current
    const delta = Props.map(k => [k, now[k] - from.props.current[k]] as const).filter(([, d]) => d !== 0)
    return (
        <>
            {r.events.slice(1).map(e => (
                <span key={e}>
                    → <E id={e} />
                </span>
            ))}
            {r.talents.length > 0 && (
                <span>
                    [天赋]
                    {r.talents.map(t => (
                        <T key={t} id={t} />
                    ))}
                </span>
            )}
            {delta.length > 0 && (
                <span className="font-mono">
                    {delta.map(([k, d]) => `${properties[k]}${d > 0 ? '+' : ''}${d}`).join(' ')}
                </span>
            )}
            {r.achievements.length > 0 && (
                <span>
                    [成就]
                    {r.achievements.map(a => (
                        <A key={a} id={a} />
                    ))}
                </span>
            )}
            {r.state.life < 1 && <span className="death">☠ 人生结束</span>}
            {r.state.life > from.life && <span className="revive">✚ 复活</span>}
        </>
    )
}

/**
 * 逐年推演按需计算：以不可变的 状态 / 指定 / 存档 对象为键缓存，
 * 任一变化即自然失效，旧结果随对象回收。
 */
const years = new WeakMap<GameState, WeakMap<ReadonlyMap<string, unknown>, WeakMap<ProfileState, Foresight<unknown>>>>()
function yearAhead(state: GameState, profile: ProfileState, destiny: ReadonlyMap<string, unknown>) {
    let byDestiny = years.get(state)
    if (!byDestiny) years.set(state, (byDestiny = new WeakMap()))
    let byProfile = byDestiny.get(destiny)
    if (!byProfile) byDestiny.set(destiny, (byProfile = new WeakMap()))
    let f = byProfile.get(profile)
    if (!f) byProfile.set(profile, (f = condition(foresee(fate => next(state, profile, fate), { overrides: destiny, ...FateBudget.year }))))
    return f
}
/**
 * 概率为 0 的事件若被强行指定会怎样：把它写进该年的事件点，推演这一年，取概率最大的分支。
 * 以 状态 / 指定 / 存档 对象为键缓存，按事件 id 惰性计算。
 */
const forcedYears = new WeakMap<GameState, WeakMap<ReadonlyMap<string, unknown>, WeakMap<ProfileState, Map<number, Branch<unknown>>>>>()
function ifForced(from: GameState, profile: ProfileState, destiny: ReadonlyMap<string, unknown>, key: string, id: number) {
    let byDestiny = forcedYears.get(from)
    if (!byDestiny) forcedYears.set(from, (byDestiny = new WeakMap()))
    let byProfile = byDestiny.get(destiny)
    if (!byProfile) byDestiny.set(destiny, (byProfile = new WeakMap()))
    let byId = byProfile.get(profile)
    if (!byId) byProfile.set(profile, (byId = new Map()))
    let b = byId.get(id)
    if (!b) {
        const f = condition(foresee(fate => next(from, profile, fate), { overrides: new Map(destiny).set(key, new Force(id)), ...FateBudget.year }))
        b = f.branches.reduce((best, x) => (x.p > best.p ? x : best), f.branches[0]!)
        byId.set(id, b)
    }
    return b
}
const tries = new WeakMap<Foresight<unknown>, Trie>()
function trieOf(f: Foresight<unknown>) {
    let t = tries.get(f)
    if (!t) tries.set(f, (t = buildTrie(f)))
    return t
}

/** 正在查看的路径（节点 id 列表，自开局起的绝对路径） */
const focusAtom = atom<string[]>([])

export interface BrowserProps {
    kind: Kind
    foresight: Foresight<unknown>
    /** 年份推演的起点状态 */
    from?: GameState
    /** “现在”的说明 */
    now: string
    picked?: Set<number>
}

export function Browser({ kind, foresight, from, now, picked }: BrowserProps) {
    const history = useFateHistory()
    const [profile] = useProfile()
    const { cheat, destiny, one, path } = useDestine()
    const [focus, setFocus] = useAtom(focusAtom)
    const [showImpossible] = useAtom(showImpossibleAtom)
    const rootId = useMemo(() => history.map(segment).join('/'), [history])
    const rootTrie = trieOf(foresight)

    const children = (n: Node): Level | null => {
        if (n.trie.children.size) return level(n.id, n.trie, n.abs, n.kind, n.exact, n.from)
        if (!alive(n)) return null
        const state = (n.trie.branch!.result as NextResult).state
        const f = yearAhead(state, profile, destiny)
        return level(n.id, trieOf(f), n.abs, 'year', f.exact, state)
    }

    // 解析面包屑：已成为历史的部分自动移除，与现实分叉则止步
    let current = level(rootId, rootTrie, 1, kind, foresight.exact, from)
    const crumbs: Node[] = []
    for (const id of focus.filter(id => within(id, rootId))) {
        const n = current.nodes.find(x => x.id === id)
        if (!n) break
        const lv = children(n)
        if (!lv) break
        crumbs.push(n)
        current = lv
    }
    const go = (ids: string[]) => setFocus(ids)
    const segments = segmentsOf(crumbs)
    const enter = (n: Node) => canEnter(n) && go([...crumbs.map(c => c.id), n.id])
    // 路径中本就是强行指定的选择保持强行指定
    const asPin = (c: Choice) => ({ key: c.key, value: c.value, force: c.forced === 'force' })
    const destineTo = (n: Node) => path([...crumbs.map(c => asPin(c.choice)), asPin(n.choice)])
    const forceTo = (id: number, key: string) => path([...crumbs.map(c => asPin(c.choice)), { key, value: id, force: true }])
    const hidden = showImpossible ? current.hidden?.list : undefined

    if (current.nodes.length === 0 && !current.hidden) {
        return <div className="tree-empty">{current.error ? errorText(current.error) : '没有随机分支：结果已确定'}</div>
    }
    const last = crumbs.at(-1)
    return (
        <div className="browser">
            <Crumbs root={now} segments={segments} onGo={go} />
            <div className="level-title">
                <span>{current.title}</span>
                {!current.exact && <span className="warn">分支过多，概率为抽样估计</span>}
                {current.nodes.some(n => n.trie.ghost) && <span className="note">已指定，其余分支（淡色）不会发生</span>}
                {last && <span className="abs font-mono">到达此处 {percent(last.abs, last.exact)}</span>}
            </div>
            <ul className="branches">
                {current.nodes.map(n => {
                    const forced = pinned(n.choice) && !n.trie.ghost
                    const enterable = canEnter(n)
                    const err = !!n.trie.branch?.error
                    return (
                        <li
                            key={n.id}
                            className={`branch ${n.trie.ghost ? 'ghost' : ''} ${forced ? 'forced' : ''} ${err ? 'error' : ''} ${enterable ? 'enterable' : ''}`}
                            onClick={() => enter(n)}
                        >
                            <span className="p font-mono" title={`累计 ${percent(n.abs, n.exact)}`}>
                                {percent(n.cond, n.exact)}
                            </span>
                            <div className="main">
                                <div className="label">{choiceText(n.choice)}</div>
                                <div className="detail">
                                    {forced && <span className="tag">{n.choice.forced === 'force' ? '✓ 已强行指定' : '✓ 已指定'}</span>}
                                    {n.choice.forced === 'unreachable' && <span className="tag warn">指定不可达</span>}
                                    {!n.trie.ghost && detail(n.trie.branch, n.kind, n.from, picked)}
                                </div>
                            </div>
                            <div className="side">
                                {cheat && (
                                    <button
                                        className="destine"
                                        title={forced ? '取消指定' : '指定命运走向这里（含面包屑中的各步）'}
                                        onClick={e => {
                                            e.stopPropagation()
                                            if (forced) one(n.choice.point, undefined)
                                            else destineTo(n)
                                        }}
                                    >
                                        {forced ? '取消' : '指定'}
                                    </button>
                                )}
                                <span className="go">{enterable ? '›' : ''}</span>
                            </div>
                        </li>
                    )
                })}
                {current.nodes.length === 0 && current.error !== undefined && <li className="tree-empty">{errorText(current.error)}</li>}
                {hidden?.map(h => (
                    <li key={`hidden-${h.id}`} className={`branch ghost hidden ${cheat ? 'usable' : ''}`}>
                        <span className="p font-mono">0%</span>
                        <div className="main">
                            <div className="label">
                                <E id={h.id} />
                            </div>
                            <div className="detail">
                                <span className="tag dim">{h.why}</span>
                                <span className="font-mono">
                                    第 {h.level} 层 · 权重 {h.weight}
                                </span>
                                {/* 若强行让它发生的效果 */}
                                {current.from && detail(ifForced(current.from, profile, destiny, current.hidden!.key, h.id), 'year', current.from)}
                            </div>
                        </div>
                        <div className="side">
                            {cheat && (
                                <button className="destine" title="无视条件，强行让这个事件发生" onClick={() => forceTo(h.id, current.hidden!.key)}>
                                    强制
                                </button>
                            )}
                        </div>
                    </li>
                ))}
            </ul>
        </div>
    )
}
export default Browser
