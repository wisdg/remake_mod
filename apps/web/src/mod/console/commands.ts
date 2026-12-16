import { getDefaultStore } from 'jotai'
import * as hooks from '@remake/hooks'
import { Step, Mode, openBoxes as open } from '@remake/hooks'
import type { GameState, Properties, ProfileState } from '@remake/core'
import { summary, triggerEvent, propsEffect, exclude, pointKey, pointOfKey, nextEventPoint, Force, unforce } from '@remake/core'
import type { Point } from '@remake/core'
import { talents, events, achievements, characters } from '@remake/data'
import { properties } from '@remake/data/etc/display'
import { set as storageSet } from '@/storage'
import { CommandDispatcher, CommandError, LiteralNode, literal as lit, argument as arg, variadic, quote } from './brigadier'
import type { CommandNode, CommandContext, ArgumentType } from './brigadier'
import { integer, greedy, choice, talent, achievement, event, chara, UniqueName } from './arguments'
import { functionsAtom } from '../state'
import { inspectYear } from '@remake/core'
import { openEvents } from '../openEvents'
import { Reserved, isValidName, compileFunction, functionArgs, signature, Syntax } from './functions'
import { guardPages } from './guards'
import { rank } from './pinyin'
import { ScriptError, bindArgs, parseExpr, evalExpr, runProgram, eachCommand, builtins, MaxSteps } from './script'
import type { Value, Host, Env, Program } from './script'

const store = getDefaultStore()
const { stepAtom, modeAtom, destinyAtom, profileAtom, configAtom } = hooks
const { gameStateAtom, logsAtom, summaryAtom, pickedAtom, chronicleAtom } = hooks
const { replacedAtom, uniqueAtom, realizeAtom, yearAtom, rewriteAtom, rewindAtom, startAtom } = hooks
const { charaPulledAtom, charaPickedAtom, pullCharaAtom, generateUniqueAtom, submitCharaAtom } = hooks
const { allocAtom, baseAllocAtom, finalAllocAtom, leftPointsAtom, setAllocAtom, forceAllocAtom, randomAllocAtom, clearAllocAtom } = hooks

/* ---------- 输出 ---------- */

export type LineKind = 'in' | 'out' | 'ok' | 'warn' | 'err'
/** 输出片段：可带稀有度着色或弱化 */
export type { Seg } from '../codex'
import type { Seg } from '../codex'
import { talentInfo, eventInfo, achievementInfo, prereqTree, type Ln } from '../codex'
export interface Line {
    kind: LineKind
    segs: Seg[]
}
export type Printable = string | Seg[]
export interface Source {
    print(content: Printable, kind?: Exclude<LineKind, 'in'>): void
    /** 清屏 */
    clear(): void
    /** 打开函数编辑器窗口 */
    edit(name: string): void
    /**
     * 静态来源（编辑器补全与检查用）：不看运行时的页面。
     * 页面特定的命令只在 pages（脚本里 if 页面 == … 守卫限定的页面）全落在其适用页面内时才可用；
     * 没有守卫（pages 为空）时，页面特定的命令不可用。any：全部可用（探测一条命令属于哪个页面）。
     */
    static?: boolean
    pages?: string[]
    any?: boolean
}
type Ctx = CommandContext<Source>

/** 带 Map/Set 的值格式化 */
export function fmt(value: unknown): string {
    if (typeof value === 'string') return value
    if (typeof value === 'function') return `[Function ${value.name || 'anonymous'}]`
    if (value === undefined) return 'undefined'
    return JSON.stringify(
        value,
        (_, v) => {
            if (v instanceof Set) return [...v]
            if (v instanceof Map) return Object.fromEntries(v)
            return v
        },
        2,
    )
}

const fail = (msg: string): never => {
    throw new CommandError(msg)
}
const T = (id: number): Seg => ({ text: talents.get(id)?.name ?? `#${id}`, grade: talents.get(id)?.grade })
const A = (id: number): Seg => ({ text: achievements.get(id)?.name ?? `#${id}`, grade: achievements.get(id)?.grade })
const E = (id: number): Seg => ({ text: events.get(id)?.event ?? `#${id}`, grade: events.get(id)?.grade })
/** 以分隔符拼接片段 */
const join = (segs: Seg[], sep = ' '): Seg[] => segs.flatMap((s, i) => (i ? [{ text: sep }, s] : [s]))
const line = (...parts: (string | Seg | Seg[])[]): Seg[] =>
    parts.flatMap(p => (typeof p === 'string' ? [{ text: p }] : Array.isArray(p) ? p : [p]))
const none = (segs: Seg[]) => (segs.length ? segs : [{ text: '无' }])

/* ---------- 状态访问 ---------- */

const profileOf = () => store.get(profileAtom) ?? fail('存档尚未载入')
const setProfile = (fn: (p: ProfileState) => ProfileState) => store.set(profileAtom, fn(profileOf()))
const stateOf = () => store.get(gameStateAtom) ?? fail('当前没有进行中的人生')
const setState = (s: GameState) => store.set(gameStateAtom, s)
const hasLife = () => !!store.get(gameStateAtom)

/**
 * 选中天赋变化。属性分配页依赖已开盒的结果：在该页时必须保留至少一个天赋并立即重开盲盒；
 * 其余页面清掉旧的开盒结果，等提交时再开。
 */
function setPicked(next: Set<number>, src: Source) {
    const onAlloc = store.get(stepAtom) === Step.Alloc
    if (onAlloc && next.size === 0) fail('属性分配页至少需要一个天赋；要清空请先 goto pick')
    store.set(pickedAtom, next)
    if (onAlloc) {
        openBoxes(next)
        src.print('已重新开启天赋盲盒')
    } else store.set(replacedAtom, null)
}

/* ---------- 参数选项 ---------- */

const StepChoices = choice<Step>('页面', [
    { value: Step.Idle, text: 'idle', aliases: ['首页'], tooltip: '首页' },
    { value: Step.Mode, text: 'mode', aliases: ['模式'], tooltip: '模式选择' },
    { value: Step.Chara, text: 'chara', aliases: ['名人'], tooltip: '名人选择' },
    { value: Step.Pick, text: 'pick', aliases: ['天赋'], tooltip: '天赋抽取' },
    { value: Step.Alloc, text: 'alloc', aliases: ['分配'], tooltip: '属性分配' },
    { value: Step.Play, text: 'play', aliases: ['人生'], tooltip: '人生进行中' },
    { value: Step.Summary, text: 'summary', aliases: ['总结'], tooltip: '人生总结' },
    { value: Step.Achv, text: 'achv', aliases: ['成就'], tooltip: '成就' },
    { value: Step.Thanks, text: 'thanks', aliases: ['感谢'], tooltip: '感谢' },
])
const ModeChoices = choice<Mode>('模式', [
    { value: Mode.Classic, text: 'classic', aliases: ['经典'], tooltip: '经典模式' },
    { value: Mode.Celebrity, text: 'celebrity', aliases: ['名人'], tooltip: '名人模式' },
])
type Attr = keyof Properties | 'life'
const AttrChoices = choice<Attr>('属性', [
    { value: 'charm', text: '颜值', aliases: ['chr', 'charm'] },
    { value: 'intelligence', text: '智力', aliases: ['int', 'intelligence'] },
    { value: 'strength', text: '体质', aliases: ['str', 'strength'] },
    { value: 'money', text: '家境', aliases: ['mny', 'money'] },
    { value: 'spirit', text: '快乐', aliases: ['spr', 'spirit'] },
    { value: 'age', text: '年龄', aliases: ['age'] },
    { value: 'life', text: '生命', aliases: ['lif', 'life'] },
])
const ConfigKeys: Record<string, string> = {
    features: '解锁成就/感谢所需重开次数',
    lock: '可锁定天赋数',
    mode: '进入模式选择所需重开次数',
    max: '最多选择天赋数',
    min: '最少选择天赋数',
    points: '经典模式基础属性点',
    allocate: '单项属性上限',
    spirit: '初始快乐',
    'pull.count': '天赋抽取个数',
    'chara.count': '名人抽取个数',
    'chara.knife': '名人抽取权重切线',
    'unique.limit': '唯一角色解锁所需刷新次数',
}
const ConfigChoices = choice<string>(
    '配置项',
    Object.entries(ConfigKeys).map(([k, v]) => ({ value: k, text: k, tooltip: v })),
)

/* ---------- 命令实现 ---------- */

function gotoStep(step: Step, src: Source) {
    switch (step) {
        case Step.Alloc: {
            // 从别的页面进入：此前的点数分配作废（经典模式的基础属性恒为 0）
            if (store.get(stepAtom) !== Step.Alloc) {
                store.set(clearAllocAtom)
                if (store.get(modeAtom) === Mode.Classic) store.set(baseAllocAtom, { charm: 0, intelligence: 0, strength: 0, money: 0 })
            }
            // 名人页：以选中的角色进入属性分配
            if (store.get(stepAtom) === Step.Chara) {
                try {
                    store.set(submitCharaAtom)
                } catch (e) {
                    fail(`${(e as Error).message}：pick add <名人>${store.get(charaPickedAtom)?.type === 'unique' ? '；unique generate' : ''}`)
                }
                src.print('已开启天赋盲盒', 'ok')
                break
            }
            const picked = store.get(pickedAtom)
            if (picked.size === 0) fail('尚未选定天赋，先用 pick add <天赋…>')
            if (!store.get(replacedAtom)) {
                openBoxes(picked)
                src.print('已开启天赋盲盒')
            }
            break
        }
        case Step.Play:
            // 在属性分配页，等同于点“开始新人生”
            if (!hasLife() && store.get(stepAtom) === Step.Alloc) return startLife(src)
            stateOf()
            break
        case Step.Summary: {
            const s = stateOf()
            if (s.life > 0) fail('人生尚未结束：可先 life attr 生命 set 0 再 life next')
            const r = summary(s, profileOf())
            store.set(summaryAtom, r.summary)
            setState(r.state)
            if (r.achievements.length) src.print(line('达成成就: ', join(r.achievements.map(A))), 'ok')
            break
        }
    }
    store.set(stepAtom, step)
    src.print(`→ ${step}`, 'ok')
}

function showLife(src: Source) {
    const s = stateOf()
    const c = s.props.current
    const props = (['charm', 'intelligence', 'strength', 'money', 'spirit'] as const)
        .map(k => `${properties[k]}=${c[k]}`)
        .join(' ')
    src.print(`年龄 ${c.age}  生命 ${s.life}  已指定命运 ${store.get(destinyAtom).size} 处`)
    src.print(props)
    src.print(line('天赋: ', none(join([...s.talents].map(T)))))
    src.print(line('成就: ', none(join([...s.achievements].map(A)))))
    src.print(`经历事件 ${s.events.size} 个`)
}

function setAttr(attr: Attr, value: number, src: Source) {
    const s = stateOf()
    if (attr === 'life') setState({ ...s, life: value })
    else setState({ ...s, props: propsEffect(s.props, { [attr]: value - s.props.current[attr] }) })
    src.print(`${attr === 'life' ? '生命' : properties[attr]} → ${value}`, 'ok')
}
const attrOf = (attr: Attr) => {
    const s = stateOf()
    return attr === 'life' ? s.life : s.props.current[attr]
}

function printYear(log: hooks.Log, src: Source) {
    src.print(
        line(
            `${log.age}岁 `,
            join(log.events.map(E), ' → '),
            log.talents.length ? line('  [天赋] ', join(log.talents.map(T))) : [],
            log.achievements.length ? line('  [成就] ', join(log.achievements.map(A))) : [],
        ),
    )
}

function lifeNext(years: number, src: Source) {
    let s = stateOf()
    if (s.life <= 0) fail('人生已结束')
    try {
        for (let i = 0; i < years && s.life > 0; i++) {
            const pins = store.get(destinyAtom)
            const r = store.set(yearAtom)
            s = r.state
            printYear(r.log, src)
            for (const { key, value } of r.realized)
                if (pins.has(key) && unforce(pins.get(key)) !== value)
                    src.print(`指定未命中 ${key}，实际结果 ${value}`, 'warn')
        }
    } finally {
        if (s.life <= 0) src.print('人生已结束：页面点“人生总结”或 goto summary', 'ok')
    }
}

/** 回到前 years 年之前（时间线上的存档点） */
function lifeRewind(years: number, src: Source) {
    stateOf()
    const done = store.get(chronicleAtom).length
    if (years > done) fail(`只活过 ${done} 年，不能回到 ${years} 年前`)
    store.set(rewindAtom, done - years)
    if (store.get(stepAtom) === Step.Summary) store.set(stepAtom, Step.Play)
    const age = stateOf().props.current.age
    src.print(`已回到 ${years} 年前：${age} 岁，已活 ${store.get(chronicleAtom).length} 年；之后的经历已抹去`, 'ok')
}

/** 属性分配页：点数用完后开始新人生（等同页面上的“开始新人生”） */
function startLife(src: Source, force = false) {
    const { left } = store.get(leftPointsAtom)
    if (left !== 0 && !force) fail(`${left > 0 ? `还有 ${left} 点未分配` : `超支 ${-left} 点`}：alloc set <属性> <值> 或 alloc random；作弊可用 alloc force start`)
    const achieved = store.set(startAtom)
    src.print('→ play', 'ok')
    if (achieved.length) src.print(line('达成成就: ', join(achieved.map(A))), 'ok')
}

function search<K>(items: Map<number, K>, q: string, hay: (k: K) => string[], show: (id: number, k: K) => Seg[], src: Source) {
    // 关键词可写拼音（对第一项——名称——做拼音匹配）
    const hits = [...items.entries()].filter(([id, k]) => !q || String(id) === q || hay(k).some(h => h.includes(q)) || ((hay(k)[0]?.length ?? 99) <= 12 && rank(q, hay(k)[0]!) >= 0))
    for (const [id, k] of hits.slice(0, 100)) src.print(show(id, k))
    if (hits.length > 100) src.print(`…共 ${hits.length} 条，仅显示前 100 条`)
    if (!hits.length) src.print('无匹配')
}

const run = (fn: (ctx: Ctx, src: Source) => void) => (ctx: Ctx) => fn(ctx, ctx.source)

/* ---------- 命令树 ---------- */

export const dispatcher = new CommandDispatcher<Source>()
const L = (name: string) => lit<Source>(name)
const R = <V>(name: string, type: Parameters<typeof arg<Source, V>>[1]) => arg<Source, V>(name, type)

/**
 * 命令的可用条件。运行时看当前状态（runtime）；静态来源看守卫页面是否落在 pages 内。
 * bound：页面特定的命令（没有守卫就不可用，必须写在 if 页面 == … 里）；
 * 非 bound 的只是在个别页面上换了含义（如 pick add 的天赋与名人两种参数），没有守卫时按默认含义补全。
 */
interface Gate {
    (src: Source): boolean
    pages: Step[]
    bound: boolean
}
const gate = (runtime: () => boolean, pages: Step[], bound = true): Gate =>
    Object.assign(
        (src: Source) => (src.any ? true : src.static ? (src.pages ? src.pages.every(p => (pages as string[]).includes(p)) : !bound) : runtime()),
        { pages, bound },
    )
const AllSteps = Object.values(Step)
/** 探测用来源：不输出，只带检查标志 */
export const probe = (flags: Partial<Source>): Source => ({ print() {}, clear() {}, edit() {}, ...flags })
const onChara = () => store.get(stepAtom) === Step.Chara
const onAlloc = () => store.get(stepAtom) === Step.Alloc
const AllocChoices = choice<keyof hooks.UserAllocation>('属性', [
    { value: 'charm', text: '颜值', aliases: ['chr', 'charm'] },
    { value: 'intelligence', text: '智力', aliases: ['int', 'intelligence'] },
    { value: 'strength', text: '体质', aliases: ['str', 'strength'] },
    { value: 'money', text: '家境', aliases: ['mny', 'money'] },
])
/**
 * 某年龄的事件点。没有写“第几次”时：
 * 比当前年龄大 → 即将到来的那一次；否则 → 最近一次已经历的（时光倒流会让同一年龄走多遍）。
 */
function eventPoint(age: number, nth?: number): Extract<Point, { kind: 'event' }> {
    if (nth !== undefined) return { kind: 'event', age, nth: nth - 1 }
    const s = store.get(gameStateAtom)
    if (!s) return { kind: 'event', age, nth: 0 }
    const visits = s.visits.get(age) ?? 0
    return { kind: 'event', age, nth: age > s.props.current.age ? visits : Math.max(visits - 1, 0) }
}
/** 随机属性天赋：没写“第几次”时取即将触发的那次，已触发满则取最近一次 */
function propertyPoint(ctx: Ctx, nth?: number): Extract<Point, { kind: 'property' }> {
    const t = ctx.get<number>('天赋')
    const attr = ctx.get<Attr>('属性')
    if (!talents.get(t)!.effect?.RND) fail(`${talents.get(t)!.name} 不是随机属性天赋`)
    if (attr === 'life' || attr === 'age') fail('随机属性只会加到颜值/智力/体质/家境/快乐')
    if (nth !== undefined) return { kind: 'property', talent: t, times: nth - 1 }
    const triggers = store.get(gameStateAtom)?.talentTriggers.get(t) ?? 0
    return { kind: 'property', talent: t, times: triggers < talents.get(t)!.max ? triggers : Math.max(triggers - 1, 0) }
}
/** destiny [force] event / next：force 为强行指定，无视条件让事件发生 */
const eventNodes = (force: boolean) => [
    L('event').then(
        R<number>('年龄', integer(0, 500)).then(
            R<number>('事件', event())
                .executes(run((ctx, src) => destine(eventPoint(ctx.get('年龄')), ctx.get('事件'), src, force)))
                .then(
                    L('nth').then(
                        R<number>('次数', integer(1, 99)).executes(
                            run((ctx, src) => destine(eventPoint(ctx.get('年龄'), ctx.get('次数')), ctx.get('事件'), src, force)),
                        ),
                    ),
                ),
        ),
    ),
    L('next').then(
        R<number>('事件', event()).executes(
            run((ctx, src) => {
                const s = store.get(gameStateAtom)
                const point = s ? nextEventPoint(s) : eventPoint(0)
                destine(point, ctx.get('事件'), src, force)
            }),
        ),
    ),
]

const commandNames = () =>
    dispatcher.root.children.map(c => ({ value: c, text: c.name, tooltip: Descriptions[c.name] }))
const Descriptions: Record<string, string> = {
    help: '查看命令用法',
    clear: '清屏',
    goto: '跳转页面',
    mode: '查看/切换游戏模式',
    destiny: '指定命运：盲盒、随机属性、某年事件的结果；对已发生的会改写过去',
    profile: '存档',
    config: '运行配置',
    talent: '天赋数据',
    achievement: '成就数据与授予',
    event: '事件数据与前提反查',
    pick: '本局选中的天赋',
    lock: '下次必定抽到的锁定天赋',
    unique: '唯一角色（名人模式）',
    alloc: '属性分配页的点数分配、开始新人生',
    life: '进行中的人生',
    function: '函数：把一串命令存成脚本，一次执行（参照 Minecraft）',
    say: '输出一段文字（常用于函数里）',
    var: '列出、设置或删除脚本全局变量',
    eval: '求脚本表达式的值',
}

dispatcher.register(
    L('help')
        .executes(
            run((_, src) => {
                for (const c of dispatcher.root.children) {
                    if (!c.canUse(src)) continue
                    src.print(line(dispatcher.smartUsage(c, src), { text: `  ${Descriptions[c.name] ?? ''}`, grade: 0 }))
                }
                src.print('Tab/↑↓ 选择补全，Enter 执行；天赋、成就可直接写名称')
            }),
        )
        .then(
            R<CommandNode<Source>>('命令', choice('命令', commandNames)).executes(
                run((ctx, src) => {
                    const node = ctx.get<CommandNode<Source>>('命令')
                    src.print(Descriptions[node.name] ?? '')
                    for (const u of dispatcher.allUsage(node, src)) src.print(u)
                }),
            ),
        ),
    L('clear').executes(run((_, src) => src.clear())),
    L('goto').then(R<Step>('页面', StepChoices).executes(run((ctx, src) => gotoStep(ctx.get('页面'), src)))),
    L('mode')
        .executes(run((_, src) => src.print(`当前模式: ${store.get(modeAtom)}`)))
        .then(
            R<Mode>('模式', ModeChoices).executes(
                run((ctx, src) => {
                    store.set(modeAtom, ctx.get<Mode>('模式'))
                    src.print(`模式 → ${ctx.get('模式')}`, 'ok')
                }),
            ),
        ),
    L('destiny')
        .executes(run((_, src) => showDestiny(src)))
        .then(
            L('clear').executes(
                run((_, src) => {
                    store.set(destinyAtom, new Map())
                    src.print('已取消全部指定，未来重归天意', 'ok')
                }),
            ),
            L('replace').then(
                R<number>('盲盒', talent()).then(
                    R<number>('结果', talent()).executes(
                        run((ctx, src) => {
                            const box = ctx.get<number>('盲盒')
                            if (!talents.get(box)!.replacement) fail(`${talents.get(box)!.name} 不是盲盒天赋`)
                            destine({ kind: 'replace', talent: box }, ctx.get('结果'), src)
                        }),
                    ),
                ),
            ),
            L('property').then(
                R<number>('天赋', talent()).then(
                    R<Attr>('属性', AttrChoices)
                        .executes(run((ctx, src) => destine(propertyPoint(ctx), ctx.get('属性'), src)))
                        .then(L('nth').then(R<number>('次数', integer(1, 99)).executes(run((ctx, src) => destine(propertyPoint(ctx, ctx.get('次数')), ctx.get('属性'), src))))),
                ),
            ),
            ...eventNodes(false),
            L('force').then(...eventNodes(true)),
        ),
    L('profile')
        .executes(
            run((_, src) => {
                const p = profileOf()
                src.print(`重开 ${p.times} 次`)
                src.print(`成就 ${p.achievements.size}/${achievements.size}  事件 ${p.events.size}/${events.size}  天赋 ${p.talents.size}/${talents.size}`)
                src.print(line('锁定: ', none(join((p.locked ?? []).map(T)))))
            }),
        )
        .then(
            L('export').executes(
                run((_, src) => {
                    const json = JSON.stringify(profileOf(), (_, v) => (v instanceof Set ? [...v] : v))
                    src.print(json)
                    navigator.clipboard?.writeText(json).then(
                        () => src.print('已复制到剪贴板', 'ok'),
                        () => {},
                    )
                }),
            ),
            L('import').then(
                R<string>('json', greedy()).executes(
                    run((ctx, src) => {
                        let o: any
                        try {
                            o = JSON.parse(ctx.get('json'))
                        } catch (e) {
                            return fail(`json 解析失败: ${(e as Error).message}`)
                        }
                        store.set(profileAtom, {
                            ...o,
                            times: Number(o.times) || 0,
                            achievements: new Set<number>(o.achievements ?? []),
                            events: new Set<number>(o.events ?? []),
                            talents: new Set<number>(o.talents ?? []),
                        })
                        src.print('存档已导入', 'ok')
                    }),
                ),
            ),
            L('reset').executes(
                run((_, src) => {
                    store.set(profileAtom, {
                        times: 0,
                        achievements: new Set<number>(),
                        events: new Set<number>(),
                        talents: new Set<number>(),
                    })
                    src.print('存档已清空', 'ok')
                }),
            ),
            L('times')
                .executes(run((_, src) => src.print(`重开 ${profileOf().times} 次`)))
                .then(
                    R<number>('次数', integer(0)).executes(
                        run((ctx, src) => {
                            const times = ctx.get<number>('次数')
                            setProfile(p => ({ ...p, times }))
                            src.print(`重开次数 → ${times}`, 'ok')
                        }),
                    ),
                ),
        ),
    L('config')
        .executes(
            run((_, src) => {
                for (const k of Object.keys(ConfigKeys)) src.print(line(`${k} = ${configGet(k)}`, { text: `  ${ConfigKeys[k]}`, grade: 0 }))
            }),
        )
        .then(
            R<string>('配置项', ConfigChoices)
                .executes(run((ctx, src) => src.print(`${ctx.get('配置项')} = ${configGet(ctx.get('配置项'))}`)))
                .then(
                    R<number>('值', integer()).executes(
                        run((ctx, src) => {
                            const key = ctx.get<string>('配置项')
                            const n = ctx.get<number>('值')
                            const cfg = store.get(configAtom) ?? fail('配置尚未注入')
                            const [a, b] = key.split('.') as [string, string | undefined]
                            const next: any = { ...cfg }
                            if (b) next[a] = { ...next[a], [b]: n }
                            else next[a] = n
                            store.set(configAtom, next)
                            src.print(`${key} → ${n}`, 'ok')
                        }),
                    ),
                ),
        ),
    L('talent').then(
        L('search').then(
            R<string>('关键词', greedy()).executes(
                run((ctx, src) =>
                    search(talents, ctx.get<string>('关键词').trim(), t => [t.name, t.description], (id, t) => line(T(id), ` #${id} ${t.description}`), src),
                ),
            ),
        ),
        L('info').then(
            R<number>('天赋', talent())
                .executes(run((ctx, src) => printLines(talentInfo(ctx.get('天赋')), src)))
                .then(L('raw').executes(run((ctx, src) => src.print(fmt(talents.get(ctx.get('天赋'))))))),
        ),
    ),
    L('achievement').then(
        L('search')
            .executes(run((_, src) => achvSearch('', src)))
            .then(R<string>('关键词', greedy()).executes(run((ctx, src) => achvSearch(ctx.get<string>('关键词').trim(), src)))),
        L('info').then(
            R<number>('成就', achievement())
                .executes(run((ctx, src) => printLines(achievementInfo(ctx.get('成就')), src)))
                .then(L('raw').executes(run((ctx, src) => src.print(fmt(achievements.get(ctx.get('成就'))))))),
        ),
        L('grant')
            .then(L('all').executes(run((_, src) => grant([...achievements.keys()], src))))
            .then(R<number[]>('成就', variadic(achievement())).executes(run((ctx, src) => grant(ctx.get('成就'), src)))),
        L('revoke')
            .then(L('all').executes(run((_, src) => revoke([...achievements.keys()], src))))
            .then(R<number[]>('成就', variadic(achievement())).executes(run((ctx, src) => revoke(ctx.get('成就'), src)))),
    ),
    L('event').then(
        L('why').then(R<number>('事件', event()).executes(run((ctx, src) => {
            const id = ctx.get<number>('事件')
            const view = inspectYear({ state: stateOf(), profile: profileOf() })(id)
            const percent = (p: number) => (100 * p).toFixed(2) + '%'
            const when = view.actualAge === view.age ? view.age + ' 岁' : '实际 ' + view.actualAge + ' 岁 · 修正 ' + view.age + ' 岁'
            src.print(when + ' · 自然分布' + (view.exact ? '' : '（抽样）') + ' · #' + id)
            src.print('主事件 ' + percent(view.main) + ' · 分支带入 ' + percent(view.viaBranch))
            for (const reason of view.reasons) src.print(reason)
            for (const o of view.outcomes) if (o.chain.length > 1) src.print(o.chain.join(' → '))
            if (view.empty) src.print('无可选事件 ' + percent(view.empty), 'warn')
        }))),
        ...(import.meta.env.DEV ? [L('edit').then(R<number>('事件', event()).executes(run(ctx => openEvents(ctx.get('事件')))))] : []),
        L('search').then(
            R<string>('关键词', greedy()).executes(
                run((ctx, src) =>
                    search(events, ctx.get<string>('关键词').trim(), e => [e.event, e.postEvent ?? ''], (id, e) => line(`#${id} `, E(id), e.postEvent ? ` ${e.postEvent}` : ''), src),
                ),
            ),
        ),
        L('info').then(
            R<number>('事件', event())
                .executes(run((ctx, src) => printLines(eventInfo(ctx.get('事件')), src)))
                .then(L('raw').executes(run((ctx, src) => src.print(fmt(events.get(ctx.get('事件'))))))),
        ),
        L('prereq').then(
            R<number>('事件', event())
                .executes(run((ctx, src) => printLines(prereqTree(ctx.get('事件'), 2), src)))
                .then(R<number>('深度', integer(0, 8)).executes(run((ctx, src) => printLines(prereqTree(ctx.get('事件'), ctx.get('深度')), src)))),
        ),
    ),
    L('pick')
        .executes(run((_, src) => (onChara() ? showCharas(src) : src.print(line('已选: ', none(join([...store.get(pickedAtom)].map(T))))))))
        .then(
            L('add').then(
                R<number[]>('天赋', variadic(talent()))
                    .requires(gate(() => !onChara(), AllSteps.filter(x => x !== Step.Chara), false))
                    .executes(
                        run((ctx, src) => {
                            const next = new Set(store.get(pickedAtom))
                            for (const id of ctx.get<number[]>('天赋')) {
                                const conflict = exclude(id, next)
                                if (conflict != null) src.print(line('注意: ', T(id), ' 与 ', T(conflict), ' 互斥'), 'warn')
                                next.add(id)
                            }
                            setPicked(next, src)
                            src.print(line('已选 → ', join([...next].map(T))), 'ok')
                        }),
                    ),
                R<number | 'unique'>('名人', chara())
                    .requires(gate(onChara, [Step.Chara]))
                    .executes(
                        run((ctx, src) => {
                            const c = ctx.get<number | 'unique'>('名人')
                            store.set(charaPickedAtom, c === 'unique' ? { type: 'unique' } : { type: 'character', id: c })
                            src.print(line('已选 → ', charaName(c)), 'ok')
                            if (c === 'unique' && !store.get(hooks.uniqueAtom)) src.print('尚未生成唯一角色：unique generate', 'warn')
                        }),
                    ),
            ),
            L('remove').then(
                R<number[]>('天赋', variadic(talent()))
                    .requires(gate(() => !onChara(), AllSteps.filter(x => x !== Step.Chara), false))
                    .executes(
                        run((ctx, src) => {
                            const next = new Set(store.get(pickedAtom)).difference(new Set(ctx.get<number[]>('天赋')))
                            setPicked(next, src)
                            src.print(line('已选 → ', none(join([...next].map(T)))), 'ok')
                        }),
                    ),
            ),
            L('clear').executes(
                run((_, src) => {
                    if (onChara()) store.set(charaPickedAtom, null)
                    else setPicked(new Set(), src)
                    src.print('已清空选择', 'ok')
                }),
            ),
            L('refresh')
                .requires(gate(onChara, [Step.Chara]))
                .executes(
                    run((_, src) => {
                        store.set(pullCharaAtom)
                        store.set(charaPickedAtom, null)
                        showCharas(src)
                    }),
                ),
        ),
    L('lock')
        .executes(run((_, src) => src.print(line('锁定: ', none(join((profileOf().locked ?? []).map(T)))))))
        .then(
            L('add').then(R<number[]>('天赋', variadic(talent())).executes(run((ctx, src) => setLocked(l => [...new Set([...l, ...ctx.get<number[]>('天赋')])], src)))),
            L('remove').then(
                R<number[]>('天赋', variadic(talent())).executes(
                    run((ctx, src) => {
                        const del = new Set(ctx.get<number[]>('天赋'))
                        setLocked(l => l.filter(id => !del.has(id)), src)
                    }),
                ),
            ),
            L('clear').executes(run((_, src) => setLocked(() => [], src))),
        ),
    L('unique')
        .executes(
            run((_, src) => {
                const u = store.get(uniqueAtom)
                if (!u) return src.print('尚未生成唯一角色')
                src.print(`颜值=${u.property.CHR} 智力=${u.property.INT} 体质=${u.property.STR} 家境=${u.property.MNY}`)
                src.print(line('天赋: ', join(u.talent.map(T))))
            }),
        )
        .then(
            L('generate').executes(
                run((_, src) => {
                    const had = !!store.get(uniqueAtom)
                    store.set(generateUniqueAtom)
                    src.print(had ? '唯一角色已存在（每人只能生成一次）' : '已生成唯一角色', 'ok')
                }),
            ),
            L('reset').executes(
                run((_, src) => {
                    store.set(uniqueAtom, null)
                    storageSet('unique', '')
                    src.print('唯一角色已重置，可重新生成', 'ok')
                }),
            ),
        ),
    L('life')
        .requires(gate(hasLife, [Step.Play, Step.Summary]))
        .executes(run((_, src) => showLife(src)))
        .then(
            L('attr').then(
                R<Attr>('属性', AttrChoices)
                    .executes(run((ctx, src) => src.print(`${attrName(ctx.get('属性'))} = ${attrOf(ctx.get('属性'))}`)))
                    .then(
                        L('set').then(R<number>('值', integer()).executes(run((ctx, src) => setAttr(ctx.get('属性'), ctx.get('值'), src)))),
                        L('add').then(
                            R<number>('增量', integer()).executes(
                                run((ctx, src) => setAttr(ctx.get('属性'), attrOf(ctx.get('属性')) + ctx.get<number>('增量'), src)),
                            ),
                        ),
                    ),
            ),
            L('talent').then(
                L('add').then(
                    R<number[]>('天赋', variadic(talent())).executes(
                        run((ctx, src) => {
                            const s = stateOf()
                            const list = ctx.get<number[]>('天赋')
                            setState({ ...s, talents: s.talents.union(new Set(list)) })
                            src.print(line('追加天赋 ', join(list.map(T))), 'ok')
                        }),
                    ),
                ),
            ),
            L('event').then(
                R<number>('事件', event()).executes(
                    run((ctx, src) => {
                        const s = stateOf()
                        const r = triggerEvent(ctx.get('事件'), s, profileOf())
                        setState(r.state)
                        const { age, ...props } = r.state.props.current
                        store.set(logsAtom, logs => [...logs, {
                            age, insertedAt: s.props.current.age, turn: Math.max(0, store.get(chronicleAtom).length - 1),
                            events: r.triggers, talents: [], achievements: [], end: r.state.life < 1, props,
                        }])
                        src.print(line('触发 ', join(r.triggers.map(E), ' → ')), 'ok')
                    }),
                ),
            ),
            L('next')
                .executes(run((_, src) => lifeNext(1, src)))
                .then(R<number>('年数', integer(1, 10000)).executes(run((ctx, src) => lifeNext(ctx.get('年数'), src)))),
            L('rewind')
                .executes(run((_, src) => lifeRewind(1, src)))
                .then(R<number>('年数', integer(1, 10000)).executes(run((ctx, src) => lifeRewind(ctx.get('年数'), src)))),
        ),
    L('say').then(R<string>('文字', greedy()).executes(run((ctx, src) => src.print(ctx.get<string>('文字'))))),
    L('alloc')
        .requires(gate(onAlloc, [Step.Alloc]))
        .executes(run((_, src) => showAlloc(src)))
        .then(
            L('set').then(
                R<keyof hooks.UserAllocation>('属性', AllocChoices).then(
                    R<number>('值', integer()).executes(run((ctx, src) => setAlloc(ctx.get('属性'), ctx.get<number>('值'), src))),
                ),
            ),
            L('add').then(
                R<keyof hooks.UserAllocation>('属性', AllocChoices).then(
                    R<number>('增量', integer()).executes(
                        run((ctx, src) => {
                            const key = ctx.get<keyof hooks.UserAllocation>('属性')
                            setAlloc(key, store.get(allocAtom)[key] + ctx.get<number>('增量'), src)
                        }),
                    ),
                ),
            ),
            // 作弊：不受单项上限与剩余点数限制，点数用不完或超支也能开始
            L('force').then(
                L('set').then(
                    R<keyof hooks.UserAllocation>('属性', AllocChoices).then(
                        R<number>('值', integer()).executes(run((ctx, src) => forceAlloc(ctx.get('属性'), ctx.get<number>('值'), src))),
                    ),
                ),
                L('add').then(
                    R<keyof hooks.UserAllocation>('属性', AllocChoices).then(
                        R<number>('增量', integer()).executes(
                            run((ctx, src) => {
                                const key = ctx.get<keyof hooks.UserAllocation>('属性')
                                forceAlloc(key, store.get(allocAtom)[key] + ctx.get<number>('增量'), src)
                            }),
                        ),
                    ),
                ),
                L('start').executes(run((_, src) => startLife(src, true))),
            ),
            L('random').executes(
                run((_, src) => {
                    store.set(randomAllocAtom)
                    showAlloc(src)
                }),
            ),
            L('clear').executes(
                run((_, src) => {
                    store.set(clearAllocAtom)
                    showAlloc(src)
                }),
            ),
            L('start').executes(run((_, src) => startLife(src))),
        ),
    L('function')
        .executes(run((_, src) => listFunctions(src)))
        .then(
            L('list').executes(run((_, src) => listFunctions(src))),
            L('show').then(R<string>('函数', functionName()).executes(run((ctx, src) => showFunction(ctx.get('函数'), src)))),
            L('edit').then(
                R<string>('函数', functionName(true)).executes(
                    run((ctx, src) => {
                        const name = ctx.get<string>('函数')
                        checkName(name)
                        src.edit(name)
                    }),
                ),
            ),
            L('delete').then(
                R<string>('函数', functionName()).executes(
                    run((ctx, src) => {
                        const name = ctx.get<string>('函数')
                        const { [name]: _, ...rest } = store.get(functionsAtom)
                        store.set(functionsAtom, rest)
                        src.print(`已删除函数 ${name}`, 'ok')
                    }),
                ),
            ),
            L('syntax').executes(run((_, src) => Syntax.split('\n').forEach(l => src.print(l)))),
            R<string>('函数', functionName())
                .executes(callFunction, checkCall)
                .then(R('参数', functionArgs(name => functionsOf()[name]!)).executes(callFunction, checkCall)),
        ),
    L('var')
        .executes(run((_, src) => listVars(src)))
        .then(
            L('set').then(
                R<string>('名称', variableName()).then(
                    R<string>('表达式', greedy('表达式')).executes(
                        run((ctx, src) => {
                            const name = ctx.get<string>('名称')
                            globals.set(name, evaluate(ctx.get('表达式')))
                            src.print(`${name} = ${format(globals.get(name)!)}`, 'ok')
                        }),
                    ),
                ),
            ),
            L('delete').then(
                R<string>('名称', variableName()).executes(
                    run((ctx, src) => {
                        const name = ctx.get<string>('名称')
                        if (!globals.delete(name)) fail(`没有全局变量 ${name}`)
                        src.print(`已删除 ${name}`, 'ok')
                    }),
                ),
            ),
        ),
    L('eval').then(R<string>('表达式', greedy('表达式')).executes(run((ctx, src) => src.print(format(evaluate(ctx.get('表达式'))))))),
)

function configGet(key: string) {
    const cfg = store.get(configAtom)
    return key.split('.').reduce<any>((o, p) => o?.[p], cfg)
}
const attrName = (a: Attr) => (a === 'life' ? '生命' : properties[a])

/** 开盲盒（与页面提交相同：以指定为条件抽取，记入历史并清除已生效的指定） */
function openBoxes(list: Set<number>) {
    const { result, realized } = open(list, store.get(destinyAtom))
    store.set(replacedAtom, result)
    store.set(realizeAtom, realized, 'replace')
}

function pointText(p: Point, value: unknown): Seg[] {
    const nth = (n: number) => (n > 0 ? `（第 ${n + 1} 次）` : '')
    switch (p.kind) {
        case 'replace':
            return line('盲盒 ', T(p.talent), ' → ', T(value as number))
        case 'property':
            return line('随机属性 ', T(p.talent), nth(p.times), ` → ${properties[value as keyof Properties]}`)
        case 'event':
            return line(`${p.age} 岁${nth(p.nth)} → `, E(value as number))
    }
}
function showDestiny(src: Source) {
    const d = store.get(destinyAtom)
    if (!d.size) return src.print('没有指定：一切按天意')
    for (const [k, v] of d) src.print(line(pointText(pointOfKey(k), unforce(v)), v instanceof Force ? '  （强行）' : ''))
}
/**
 * 指定一个随机点的结果。尚未发生的留待届时生效；已经发生且结果不同的会改写过去：
 * 回到它发生之前，按指定重新经历，一直走回原来的年数。
 * force：强行指定，无视条件让它发生（仅事件）。
 */
function destine(point: Point, value: unknown, src: Source, force = false) {
    if (force && point.kind !== 'event') fail('只有事件可以强行指定')
    const before = store.get(destinyAtom)
    store.set(destinyAtom, new Map(before).set(pointKey(point), force ? new Force(value) : value))
    let r
    try {
        r = store.set(rewriteAtom)
    } catch (e) {
        store.set(destinyAtom, before)
        return fail((e as Error).message)
    }
    if (!r) {
        const tail = force ? '（强行：无视条件，届时必定发生）' : '（若届时不在可选范围内则不生效）'
        return src.print(line(force ? '已强行指定 ' : '已指定 ', pointText(point, value), tail), 'ok')
    }
    if (r.missed.length || r.unreached?.length) {
        store.set(destinyAtom, before)
        if (r.missed.length) src.print(`指定未命中，已保留原局（${r.missed.join('、')}）`, 'warn')
        if (r.unreached?.length) src.print(`新路径未到达指定位置，已保留原局（${r.unreached.join('、')}）`, 'warn')
        return
    }
    const logs = store.get(logsAtom)
    const offset = r.to === 'pick' ? 0 : store.get(chronicleAtom)[r.to]!.logIndex
    const where = r.to === 'pick' ? '开盲盒前' : `第 ${r.to + 1} 年（${logs[offset]?.age ?? '?'} 岁）之前`
    src.print(line('已改写过去：回到', where, '，按指定重新经历了 ', `${r.replayed} 年`, '：', pointText(point, value)), 'ok')
    if (typeof r.to === 'number') for (const log of logs.slice(offset)) printYear(log, src)
    if ((store.get(gameStateAtom)?.life ?? 1) <= 0) src.print('改写后的人生已在此之前结束', 'warn')
}

/* ---------- 名人 ---------- */

const charaName = (c: number | 'unique'): Seg => (c === 'unique' ? { text: UniqueName } : { text: characters.get(c)?.name ?? `#${c}` })
function showCharas(src: Source) {
    const pulled = store.get(charaPulledAtom)
    const picked = store.get(charaPickedAtom)
    const unique = store.get(uniqueAtom)
    const detail = (c: { property: { CHR: number; INT: number; STR: number; MNY: number }; talent: number[] }) =>
        line(`  颜值${c.property.CHR} 智力${c.property.INT} 体质${c.property.STR} 家境${c.property.MNY}  `, join(c.talent.map(T)))
    const row = (on: boolean, name: Seg, rest: Seg[]) => src.print(line(on ? '✔ ' : '· ', name, rest))
    if (pulled.unique) row(picked?.type === 'unique', charaName('unique'), unique ? detail(unique) : line('  尚未生成：unique generate'))
    for (const id of pulled.characters) row(picked?.type === 'character' && picked.id === id, charaName(id), detail(characters.get(id)!))
    src.print('pick add <名人> 选择 · pick refresh 全都不是（重新抽取） · goto alloc 以所选角色开始')
}

/* ---------- 属性分配 ---------- */

function showAlloc(src: Source) {
    const r = store.get(leftPointsAtom)
    const alloc = store.get(allocAtom)
    const base = store.get(baseAllocAtom)
    const final = store.get(finalAllocAtom)
    src.print(`属性分配（${r.isClassic ? '经典' : '名人'}模式）：共 ${r.total} 点，已分配 ${r.alloced}，剩余 ${r.left}；单项范围 0~${r.limit}`)
    for (const k of Object.keys(alloc) as (keyof hooks.UserAllocation)[])
        src.print(`  ${properties[k]} ${alloc[k]}${r.isClassic ? '' : `（基础 ${base[k]} → 最终 ${final[k]}）`}`)
    if (r.left === 0) src.print('点数已分配完：alloc start 开始新人生', 'ok')
    else if (r.left < 0 || Object.values(alloc).some(v => v > r.limit || v < 0)) src.print('已超出规则（超支或超过单项上限）：只能 alloc force start 开始', 'warn')
}
function forceAlloc(key: keyof hooks.UserAllocation, value: number, src: Source) {
    store.set(forceAllocAtom, key, value)
    showAlloc(src)
}
function setAlloc(key: keyof hooks.UserAllocation, value: number, src: Source) {
    const actual = store.set(setAllocAtom, key, value)
    if (actual !== value) src.print(`${properties[key]} 夹到 ${actual}（受单项上限与剩余点数限制）`, 'warn')
    showAlloc(src)
}

/* ---------- 函数 ---------- */

const functionsOf = () => store.get(functionsAtom)
function checkName(name: string) {
    if (!isValidName(name)) fail(`函数名只能含字母、数字、_ . - /，且不能是 ${Reserved.join('/')}`)
}
/** 函数名参数：allowNew 时允许尚不存在的名称（edit） */
function functionName(allowNew = false): ArgumentType<string> {
    return {
        parse(reader) {
            const start = reader.cursor
            const name = reader.readString()
            if (!name) throw reader.error('应为函数名', start)
            if (!allowNew && !Object.hasOwn(functionsOf(), name)) throw reader.error(`未知函数: ${name}`, start)
            return name
        },
        suggest(b) {
            for (const [name, text] of Object.entries(functionsOf())) {
                if (rank(b.remaining, name) < 0) continue
                b.suggest(quote(name), { tooltip: signature(text) || `${text.split(/\r?\n/).length} 行` })
            }
        },
    }
}
const docOf = (text: string) => text.split(/\r?\n/).find(l => l.trim().startsWith('#'))?.replace(/^\s*#\s*/, '')
function listFunctions(src: Source) {
    const all = Object.entries(functionsOf())
    if (!all.length) return src.print('还没有函数：function edit <名称> 打开编辑器；function syntax 查看语法')
    for (const [name, text] of all) {
        const params = signature(text)
        const doc = docOf(text)
        src.print(line(name, { text: `  ${text.split(/\r?\n/).length} 行${params ? ` · 参数 ${params}` : ''}${doc ? ` · ${doc}` : ''}`, dim: true }))
    }
}
function showFunction(name: string, src: Source) {
    functionsOf()[name]!.split(/\r?\n/).forEach((l, i) => src.print(line({ text: `${String(i + 1).padStart(3)}  `, dim: true }, l)))
}
function callArgs(ctx: Ctx): Record<string, Value> {
    return ctx.has('参数') ? ctx.get('参数') : {}
}
function checkCall(ctx: Ctx) {
    const name = ctx.get<string>('函数')
    try {
        bindArgs(compileFunction(functionsOf()[name]!), callArgs(ctx))
        return null
    } catch (e) {
        const line = e instanceof ScriptError && e.line ? ` 第 ${e.line} 行` : ''
        return new CommandError(`函数 ${name}${line}：${(e as Error).message}`)
    }
}
function callFunction(ctx: Ctx) {
    runFunction(ctx.get('函数'), callArgs(ctx), ctx.source)
}

/** 一条命令因页面限制不可用时的原因；可用或根本不是命令返回 null */
function pageProblem(text: string, flags: Partial<Source>): { text: string; pages: string[] } | null {
    const strict = dispatcher.parse(text, probe(flags))
    const any = dispatcher.parse(text, probe({ any: true }))
    const at = strict.context.nodes.length
    // 全部可用时能多解析出几个节点：第一个被挡住的节点就是页面特定的那一段
    const blocked = any.context.nodes[at]?.node
    const g = blocked?.requirement as Gate | undefined
    if (!g?.pages || !g.bound || any.reader.canRead() || any.context.nodes.length <= at) return null
    const head = any.context.nodes
        .slice(0, at + 1)
        .map(n => (n.node instanceof LiteralNode ? n.node.name : `<${n.node.name}>`))
        .join(' ')
    return { text: `${head} 只在 ${g.pages.join('/')} 页面可用`, pages: g.pages }
}

/** 脚本的静态检查（编辑器用）：语法错误、页面特定命令缺少守卫、首个词不是命令的行 */
export interface Diagnostic {
    line: number
    message: string
    level: 'error' | 'warn'
}
export function checkScript(text: string): Diagnostic[] {
    let program: Program
    try {
        program = compileFunction(text)
    } catch (e) {
        return [{ line: e instanceof ScriptError ? (e.line ?? 1) : 1, message: (e as Error).message, level: 'error' }]
    }
    const known = new Set(dispatcher.root.children.map(c => c.name))
    const out: Diagnostic[] = []
    eachCommand(program, (parts, ln, guards) => {
        const first = typeof parts[0] === 'string' ? parts[0].trim().split(/\s/)[0]! : ''
        if (first && !known.has(first)) return void out.push({ line: ln, message: `未知命令 ${first}`, level: 'warn' })
        // 字面调用可直接检查签名；含插值的调用只能在运行时确定实际参数。
        if (first === 'function' && parts.length === 1) {
            const parse = dispatcher.parse((parts[0] as string).trim(), probe({ static: true }))
            const error = dispatcher.problem(parse)
            if (error) out.push({ line: ln, message: error.message, level: parse.context.args.has('函数') ? 'error' : 'warn' })
            return
        }
        // ${…} 换成占位字符后探测页面守卫
        const probeText = parts.map(p => (typeof p === 'string' ? p : '0')).join('').trim()
        const pages = guardPages(guards)
        const problem = pageProblem(probeText, { static: true, pages })
        if (!problem) return
        const hint = pages ? `；此处页面只可能是 ${pages.join('/')}` : `：请写在 if 页面 == "${problem.pages[0]}" { … } 里`
        out.push({ line: ln, message: problem.text + hint, level: 'error' })
    })
    return out
}

/** 执行一行：页面特定的命令在不对的页面上，说明它适用于哪些页面（而不是笼统的“未知命令”） */
function dispatch(text: string, src: Source) {
    try {
        dispatcher.execute(text, src)
    } catch (e) {
        if (e instanceof CommandError) {
            const problem = pageProblem(text.trim(), {})
            if (problem) throw new CommandError(`${problem.text}（当前页面 ${store.get(stepAtom)}）`)
        }
        throw e
    }
}

/* ---------- 脚本环境 ---------- */

/** 全局变量（global 语句与 var 命令），跨调用保留 */
export const globals = new Map<string, Value>()

const gameVar = (f: (s: GameState) => Value) => () => f(stateOf())
const attrVar = (k: keyof Properties) => gameVar(s => s.props.current[k])
export const hostVars: Record<string, () => Value> = {
    age: attrVar('age'),
    年龄: attrVar('age'),
    life: gameVar(s => s.life),
    生命: gameVar(s => s.life),
    charm: attrVar('charm'),
    颜值: attrVar('charm'),
    intelligence: attrVar('intelligence'),
    智力: attrVar('intelligence'),
    strength: attrVar('strength'),
    体质: attrVar('strength'),
    money: attrVar('money'),
    家境: attrVar('money'),
    spirit: attrVar('spirit'),
    快乐: attrVar('spirit'),
    years: () => store.get(chronicleAtom).length,
    已活年数: () => store.get(chronicleAtom).length,
    page: () => store.get(stepAtom),
    页面: () => store.get(stepAtom),
    left: () => store.get(leftPointsAtom).left,
    剩余点数: () => store.get(leftPointsAtom).left,
    times: () => profileOf().times,
    重开次数: () => profileOf().times,
}
/** 按名称（或 id）查数据；名称重复时要求用 id */
function idOf<K>(kind: string, items: Map<number, K>, name: (k: K) => string, v: Value | undefined): number {
    if (typeof v === 'number') {
        if (!items.has(v)) throw new ScriptError(`不存在的${kind} #${v}`)
        return v
    }
    if (typeof v !== 'string') throw new ScriptError(`${kind}应为名称或 id`)
    const hits = [...items].filter(([, k]) => name(k) === v)
    const found = hits.length ? hits : [...items].filter(([, k]) => name(k).includes(v))
    if (found.length === 1) return found[0]![0]
    throw new ScriptError(found.length ? `“${v}”对应多个${kind}（${found.map(([id]) => id).join('、')}），请用 id` : `未知${kind}：${v}`)
}
export const hostFns: Record<string, (...a: Value[]) => Value> = {
    has_talent: t => stateOf().talents.has(idOf('天赋', talents, x => x.name, t)),
    has_event: e => stateOf().events.has(idOf('事件', events, x => x.event, e)),
    has_achievement: a => stateOf().achievements.has(idOf('成就', achievements, x => x.name, a)),
}
function variableName(): ArgumentType<string> {
    return {
        parse(reader) {
            const start = reader.cursor
            const name = reader.readString()
            if (!/^[\p{L}_][\p{L}\p{N}_]*$/u.test(name)) throw reader.error(`变量名不合法：${name}`, start)
            return name
        },
        suggest(b) {
            for (const name of globals.keys())
                if (rank(b.remaining, name) >= 0) b.suggest(name, { tooltip: '全局变量' })
        },
    }
}
const globalEnv: Env = {
    get(name) {
        if (globals.has(name)) return globals.get(name)!
        const v = hostVars[name]
        if (v) return v()
        throw new ScriptError(`未知变量 ${name}`)
    },
    call(name, args) {
        const f = hostFns[name] ?? builtins[name]
        if (!f) throw new ScriptError(`未知函数 ${name}`)
        return f(...args)
    },
}
/** 在控制台求一个表达式（eval / var set） */
function evaluate(text: string): Value {
    try {
        return evalExpr(parseExpr(text), globalEnv)
    } catch (e) {
        return fail((e as Error).message)
    }
}
const format = (v: Value): string => (typeof v === 'string' ? JSON.stringify(v) : Array.isArray(v) ? `[${v.map(format).join(', ')}]` : String(v))
function listVars(src: Source) {
    if (!globals.size) return src.print('没有全局变量：脚本里 global 名称 = … 声明，或 var set <名称> <表达式>')
    for (const [k, v] of globals) src.print(`${k} = ${format(v)}`)
}

/** 脚本中途出错：错误已输出，沿调用栈静默中止 */
class ScriptAbort extends Error {}
const MaxDepth = 16
const MaxCommands = 10000
const stack: string[] = []
let commands = MaxCommands
const budget = { steps: MaxSteps }
function runFunction(name: string, args: Record<string, Value>, src: Source) {
    if (stack.length >= MaxDepth) fail(`函数调用超过 ${MaxDepth} 层：${[...stack, name].join(' → ')}（是否递归了？）`)
    if (!stack.length) {
        commands = MaxCommands
        budget.steps = MaxSteps
    }
    const where = (line?: number) => `函数 ${name}${line ? ` 第 ${line} 行` : ''}`
    const abort = (message: string, line?: number): never => {
        src.print(`${where(line)}：${message}`, 'err')
        throw new ScriptAbort()
    }
    let program: Program
    try {
        program = compileFunction(functionsOf()[name]!)
    } catch (e) {
        return abort((e as Error).message, e instanceof ScriptError ? e.line : undefined)
    }
    const host: Host = {
        vars: hostVars,
        fns: hostFns,
        command(text, ln) {
            if (--commands < 0) abort(`一次调用最多执行 ${MaxCommands} 条命令（是否死循环？）`, ln)
            src.print([{ text: `  ▸ ${text}`, dim: true }])
            if (!report(text, () => dispatch(text, src), src)) {
                src.print(`↳ ${where(ln)}出错，已中止`, 'err')
                throw new ScriptAbort()
            }
        },
    }
    stack.push(name)
    try {
        runProgram(program, { args, host, globals, budget })
    } catch (e) {
        if (e instanceof ScriptError) abort(e.message, e.line)
        throw e
    } finally {
        stack.pop()
    }
}

function setLocked(fn: (l: number[]) => number[], src: Source) {
    const next = fn(profileOf().locked ?? [])
    setProfile(p => ({ ...p, locked: next.length ? next : undefined }))
    src.print(line('锁定 → ', none(join(next.map(T)))), 'ok')
}

function achvSearch(q: string, src: Source) {
    const owned = profileOf().achievements
    search(
        achievements,
        q,
        a => [a.name, a.description],
        (id, a) => line(owned.has(id) ? '✔ ' : '· ', A(id), ` #${id} ${a.description}${a.hide ? '（隐藏）' : ''}`),
        src,
    )
}
function grant(ids: number[], src: Source) {
    setProfile(p => ({ ...p, achievements: p.achievements.union(new Set(ids)) }))
    src.print(ids.length > 5 ? `授予 ${ids.length} 个成就` : line('授予 ', join(ids.map(A))), 'ok')
}
function revoke(ids: number[], src: Source) {
    setProfile(p => ({ ...p, achievements: p.achievements.difference(new Set(ids)) }))
    src.print(ids.length > 5 ? `移除 ${ids.length} 个成就` : line('移除 ', join(ids.map(A))), 'ok')
}

const printLines = (lines: Ln[], src: Source) => lines.forEach(l => src.print(l))

/** 运行并把错误以红色输出；成功返回 true。ScriptAbort 向上传递，其余错误转为输出 */
function report(input: string, fn: () => void, src: Source): boolean {
    try {
        fn()
        return true
    } catch (e) {
        if (e instanceof ScriptAbort) throw e
        if (e instanceof CommandError) {
            const at = e.cursor
            if (at === undefined) src.print(e.message, 'err')
            else {
                const before = input.slice(Math.max(0, at - 16), at)
                src.print(line(e.message, `：${at > 16 ? '…' : ''}${before}`, { text: input.slice(at).trimEnd() || '⟵' }, '⟵[此处]'), 'err')
            }
        } else src.print(String((e as Error)?.stack ?? e), 'err')
        return false
    }
}

/** 执行一行输入；错误以红色输出，不中断控制台 */
export function execute(input: string, src: Source) {
    if (!input.trim()) return
    try {
        report(input, () => dispatch(input, src), src)
    } catch (e) {
        if (!(e instanceof ScriptAbort)) throw e
    }
}
