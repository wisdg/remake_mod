import type { Event, EventEffect } from '@remake/data'
import { achievements, talents } from '@remake/data'
import { parse, type ConditionNode } from '@remake/condition'
import { parseAtom, toExpr, type Expr } from '../src/mod/codex'
import { original, applyEdits, placements, type Catalog, type Edits, type Edit, type Fields } from '../../../packages/data/src/edits'

export { original, applyEdits, placements, type Catalog, type Edits, type Edit, type Fields }
export const names: Record<string, string> = {
    TLT: '持有天赋', EVT: '本局经历', ATLT: '历史天赋', AEVT: '历史事件', AACH: '历史成就',
    AGE: '年龄', CHR: '颜值', INT: '智力', STR: '体质', MNY: '家境', SPR: '快乐', LIF: '生命', TMS: '重开次数', SUM: '总评',
}
export const effects: (keyof EventEffect)[] = ['CHR', 'INT', 'STR', 'MNY', 'SPR', 'AGE', 'LIF']
for (const k of effects.slice(0, 6)) {
    names['H' + k] = '最高' + names[k]
    names['L' + k] = '最低' + names[k]
}
export const kinds = ['EVT', 'TLT', 'AEVT', 'ATLT', 'AACH']
export function refs(k: string, catalog: Catalog): ReadonlyMap<number, { name: string } | Event> {
    if (k === 'TLT' || k === 'ATLT') return talents
    if (k === 'AACH') return achievements
    return catalog.events
}
export function label(k: string, id: number, catalog: Catalog) {
    const item = refs(k, catalog).get(id)
    return item ? ('name' in item ? item.name : item.event) : '找不到引用'
}

export const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

/** 仅保留会影响运行的改动。同一段文案输入期间复用关系索引和已有的重走结果。 */
export function ruleKey(edits: Edits): string {
    const rules: Edits = {}
    for (const [id, { fields, pool }] of Object.entries(edits)) {
        const { effect, branch, include, exclude, NoRandom } = fields ?? {}
        if (original.events.has(Number(id)) && !pool &&
            [effect, branch, include, exclude, NoRandom].every(v => v === undefined)) continue
        const added = original.events.has(Number(id)) ? {} : { event: '', grade: 0 as const }
        rules[id] = { fields: { ...added, effect, branch, include, exclude, NoRandom }, pool }
    }
    return JSON.stringify(rules)
}
export function update(edits: Edits, id: number, delta: Edit): Edits {
    const base = original.events.get(id)
    const result = { ...edits }
    const patch: Edit = { ...edits[id], ...delta }
    const fields = { ...edits[id]?.fields, ...delta.fields }
    for (const k of Object.keys(fields) as (keyof Fields)[]) {
        if (same(fields[k] ?? null, base?.[k] ?? null)) delete fields[k]
    }
    if (Object.keys(fields).length) patch.fields = fields
    else delete patch.fields
    if (delta.pool && same(delta.pool, placements(original.ages, id))) delete patch.pool
    if (Object.keys(patch).length) result[id] = patch
    else delete result[id]
    return result
}

export function encode(e: Expr): string {
    if (typeof e === 'string') return e
    return e.items.map(child => typeof child === 'string' ? child : '(' + encode(child) + ')').join(e.op)
}

/** 编辑时拒绝游戏宽松解析器会静默跳过的残缺项。 */
export function expression(text: string): Expr {
    if (!text || text.length > 8192) throw Error('条件为空或过长')
    let depth = 0
    for (const ch of text) {
        if (ch === '(' && ++depth > 40) throw Error('嵌套过深')
        if (ch === ')' && --depth < 0) throw Error('多余的右括号')
    }
    if (depth) throw Error('缺少右括号')
    const tree = parse(text)
    function walk(n: ConditionNode) {
        if (Array.isArray(n)) {
            if (n.length % 2 === 0) throw Error('缺少条件')
            n.forEach((part, i) => {
                if (i % 2 === 0) walk(part)
                else if (part !== '|' && part !== '&') throw Error('缺少连接词')
            })
            return
        }
        if (!/^[A-Z]+(?:(?:!=|>=|<=|[<>=])-?\d+(?:\.\d+)?|[?!]\[-?\d+(?:,-?\d+)*\])$/.test(n))
            throw Error('条件格式错误 ' + n)
        const a = parseAtom(n)!
        if (!Object.hasOwn(names, a.key)) throw Error('未知字段 ' + a.key)
        if (kinds.includes(a.key) && !['?', '!', '=', '!='].includes(a.op)) throw Error('集合只支持包含或排除')
        if (![a.value].flat().every(Number.isFinite)) throw Error('数值超出范围')
    }
    walk(tree)
    return toExpr(tree)
}
export function terms(expr: Expr): string[] {
    return typeof expr === 'string' ? [expr] : expr.items.flatMap(terms)
}

function only(obj: unknown, fields: string[]) {
    if (typeof obj !== 'object' || !obj || Array.isArray(obj) || Object.keys(obj).some(k => !fields.includes(k)))
        throw Error('未知的字段或数据格式')
}
const keys = ['event', 'postEvent', 'grade', 'effect', 'include', 'exclude', 'branch', 'NoRandom', 'format']
export function validate(edits: Edits): Catalog {
    only(edits, Object.keys(edits).filter(k => /^[1-9]\d{0,8}$/.test(k)))
    for (const patch of Object.values(edits)) {
        only(patch, ['pool', 'fields'])
        if ('fields' in patch) only(patch.fields, keys)
        if ('pool' in patch) {
            if (!Array.isArray(patch.pool)) throw Error('年龄池格式无效')
            for (const row of patch.pool) only(row, ['from', 'to', 'layer', 'weight'])
        }
    }
    const catalog = applyEdits(edits)
    const visiting = new Set<number>()
    const done = new Set<number>()
    function visit(id: number) {
        if (visiting.has(id)) throw Error(`分支形成循环 #${[...visiting, id].join(' → #')}`)
        if (done.has(id)) return
        visiting.add(id)
        for (const b of catalog.events.get(id)!.branch ?? []) visit(b.event)
        visiting.delete(id)
        done.add(id)
    }
    // 未修改的原版没有引用新 ID。删除本地新增事件时同时检查其他草稿对它的引用。
    for (const k of Object.keys(edits)) {
        const e = catalog.events.get(Number(k))!
        try {
            if (typeof e.event !== 'string' || !e.event.trim()) throw Error('请填写事件正文')
            if (e.postEvent !== undefined && typeof e.postEvent !== 'string') throw Error('追加文案无效')
            if (![0, 1, 2, 3].includes(e.grade)) throw Error('稀有度无效')
            for (const flag of [e.format, e.NoRandom]) if (flag !== undefined && typeof flag !== 'boolean') throw Error('开关无效')
            if (e.effect !== undefined) {
                only(e.effect, effects)
                if (!Object.values(e.effect).every(Number.isSafeInteger)) throw Error('属性变化必须是整数')
            }
            function condition(s: string) {
                for (const term of terms(expression(s))) {
                    const { key, value } = parseAtom(term)!
                    if (!kinds.includes(key)) continue
                    for (const id of [value].flat())
                        if (!refs(key, catalog).has(id)) throw Error(`找不到${names[key]} #${id}`)
                }
            }
            if (e.include !== undefined) condition(e.include)
            if (e.exclude !== undefined) condition(e.exclude)
            if (e.branch !== undefined && !Array.isArray(e.branch)) throw Error('分支格式无效')
            for (const b of e.branch ?? []) {
                only(b, ['event', 'condition'])
                if (!catalog.events.has(b.event)) throw Error('找不到分支目标 #' + b.event)
                condition(b.condition)
            }
        } catch (err) { throw Error('#' + k + ' ' + (err as Error).message) }
    }
    for (const k of Object.keys(edits)) visit(Number(k))
    for (const { age, event } of catalog.ages.values()) {
        if (!event.some(layer => layer.some(([id]) => !catalog.events.get(id)!.NoRandom))) {
            const old = original.ages.get(age)!.event.flat().map(([id]) => id)
                .filter(id => !original.events.get(id)!.NoRandom)
            if (old.length) throw Error(age + ' 岁已无可随机抽取的事件，请检查 #' + old.join('、#'))
        }
    }
    return catalog
}
