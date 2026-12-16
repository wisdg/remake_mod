/**
 * 函数编辑器的补全：按光标所在行的语境给出建议。
 *  - 行首：脚本关键字 + 控制台命令名
 *  - 命令行：交给命令树（与控制台输入框同一套补全）
 *  - 表达式（if / while / for … in / let … = / 赋值 / ${…}）：变量、函数
 */
import { dispatcher, globals, hostVars, hostFns, probe } from './commands'
import { blockGuards, guardPages, openBlocks } from './guards'
import { Keywords, builtins } from './script'
import { ParameterTypeNames } from './functions'
import type { Suggestion } from './brigadier'
import { rank } from './pinyin'

export type Completion = Omit<Suggestion, 'start' | 'end'>
export interface Completions {
    /** 被替换的区间（文本中的绝对偏移） */
    from: number
    to: number
    items: Completion[]
}

const Ident = /[\p{L}_][\p{L}\p{N}_]*/u
/** 页面名：与 goto 一致 */
const PageNames: Record<string, string> = {
    idle: '首页',
    mode: '模式选择',
    chara: '名人选择',
    pick: '天赋抽取',
    alloc: '属性分配',
    play: '人生进行中',
    summary: '人生总结',
    achv: '成就',
    thanks: '感谢',
}
const KeywordHints: Record<string, string> = {
    let: '局部变量：let 名称 = 表达式',
    global: '全局变量：global 名称 = 表达式',
    param: '参数：param 名称[: 类型] [= 默认值]',
    if: 'if 条件 { … } else if … { … } else { … }',
    while: 'while 条件 { … }',
    for: 'for 名称 in 列表或范围 { … }',
    repeat: 'repeat 次数 { … }',
    break: '跳出循环',
    continue: '下一轮循环',
    return: '结束函数',
}
const StatementKeywords = ['let', 'global', 'param', 'if', 'while', 'for', 'repeat', 'break', 'continue', 'return']
/** 表达式的起点：这些语句头之后是表达式 */
const ExprStart = new RegExp(
    `^(?:(?:if|while|repeat)\\s+|\\}\\s*else\\s+if\\s+|for\\s+${Ident.source}\\s+in\\s+|(?:let|global|param)\\s+${Ident.source}(?:\\s*:\\s*${Ident.source})?\\s*=(?!=)\\s*|${Ident.source}\\s*(?:\\+=|-=|\\*=|/=|%=|=(?!=))\\s*)`,
    'u',
)

/** 脚本里声明过的局部名称（let / for / param / global） */
export function declared(text: string): string[] {
    const names = new Set<string>()
    for (const line of text.split('\n')) {
        const m = line.match(new RegExp(`^\\s*(?:(?:let|global|param)\\s+(${Ident.source})|for\\s+(${Ident.source})\\s+in\\b)`, 'u'))
        if (m) names.add((m[1] ?? m[2])!)
    }
    return [...names]
}

function expression(text: string, cursor: number, body: string, from: number, force: boolean): Completions | null {
    const upto = body.slice(from)
    // 页面比较里的字符串：补页面名
    const pageValue = upto.match(/(?:页面|page)\s*(?:==|!=)\s*(["'])([^"']*)$/u)
    if (pageValue) {
        const q = pageValue[2]!
        const items = Object.entries(PageNames)
            .filter(([k]) => k.startsWith(q) && k !== q)
            .map(([k, v]) => ({ text: k, tooltip: v }))
        return items.length ? { from: cursor - q.length, to: cursor, items } : null
    }
    // 页面比较的右侧：直接给出带引号的页面名
    if (/(?:页面|page)\s*(?:==|!=)\s*$/u.test(upto)) {
        return { from: cursor, to: cursor, items: Object.entries(PageNames).map(([k, v]) => ({ text: `"${k}"`, tooltip: v })) }
    }
    // 在字符串里不补全
    if (((upto.match(/"/g)?.length ?? 0) % 2) + ((upto.match(/'/g)?.length ?? 0) % 2) > 0) return null
    const token = upto.match(new RegExp(`${Ident.source}$`, 'u'))?.[0] ?? ''
    // 空词：只在“一个操作数刚要开始”的位置自动弹出（表达式开头、运算符或左括号之后），
    // 刚写完一个操作数时（if x ▮）不打扰
    if (!token && !force && !/(^\s*$|[(\[,!+\-*/%<>=&|.]\s*$)/.test(upto)) return null
    const items: (Completion & { rank: number })[] = []
    const seen = new Set<string>()
    const add = (name: string, tooltip: string, insert = name) => {
        if (seen.has(name) || name === token) return
        // 字面（前缀、子串）或拼音匹配；前缀排前
        const r = rank(token, name)
        if (r < 0) return
        seen.add(name)
        items.push({ text: insert, tooltip, rank: r })
    }
    for (const n of declared(text)) add(n, '变量')
    for (const n of globals.keys()) add(n, '全局变量')
    for (const n of Object.keys(hostVars)) add(n, '游戏状态（只读）')
    for (const n of [...Object.keys(hostFns), ...Object.keys(builtins)]) add(n, '函数', `${n}(`)
    for (const n of ['true', 'false']) add(n, '布尔值')
    items.sort((a, b) => a.rank - b.rank)
    return items.length ? { from: cursor - token.length, to: cursor, items: items.map(({ rank: _, ...i }) => i) } : null
}

/** 光标处的补全；没有可补的返回 null。force：用户主动唤出（空词也列出） */
export function complete(text: string, cursor: number, force = false): Completions | null {
    const lineStart = text.lastIndexOf('\n', cursor - 1) + 1
    const line = text.slice(lineStart, cursor)
    const body = line.trimStart()
    const base = lineStart + (line.length - body.length)
    if (body.startsWith('#')) return null

    // ${ … } 内是表达式
    const open = body.lastIndexOf('${')
    if (open >= 0 && !body.includes('}', open)) return expression(text, cursor, body, open + 2, force)

    // 外层 if 页面 == … 守卫限定的页面：页面特定的命令只在守卫内出现
    const src = probe({ static: true, pages: guardPages(blockGuards(text, cursor)) })

    // 块的结尾：在 if / else if 块里写 } 之后，给出 else if / else
    if (body.startsWith('}') && !/^\}\s*else\s+if\s+/.test(body)) {
        const inner = openBlocks(text, cursor).at(-1)?.kind
        const tail = body.slice(1).trimStart()
        if (inner !== 'if' && inner !== 'else') return null
        if (/^else\s+$/.test(tail) && inner === 'if')
            return { from: cursor, to: cursor, items: [{ text: 'if', tooltip: 'else if 条件 { … }', continues: true }, { text: '{', tooltip: 'else { … }' }] }
        if (inner === 'else' || /\s/.test(tail)) return null // else 之后不能再接 else；其余情形交给表达式
        const items: Completion[] = [
            { text: '} else if', tooltip: '否则如果：} else if 条件 {', continues: true },
            { text: '} else {', tooltip: '否则：} else {' },
        ].filter(i => i.text.replace(/\s+/g, '').startsWith(body.replace(/\s+/g, '')) && i.text !== body)
        return items.length ? { from: base, to: cursor, items } : null
    }

    // 行首的第一个词：关键字或命令名
    if (!/\s/.test(body)) {
        if (!body && !force) return null
        const q = body.toLowerCase()
        const items: Completion[] = []
        for (const k of StatementKeywords) if (k.startsWith(q) && k !== body) items.push({ text: k, tooltip: KeywordHints[k], continues: !['break', 'continue', 'return'].includes(k) })
        for (const c of dispatcher.root.children)
            if (c.canUse(src) && c.name.toLowerCase().startsWith(q) && c.name !== body && !Keywords.includes(c.name)) items.push({ text: c.name, tooltip: '命令', continues: c.children.length > 0 })
        return items.length ? { from: base, to: cursor, items } : null
    }

    const annotation = body.match(/^param\s+[\p{L}_][\p{L}\p{N}_]*\s*:\s*([a-z]*)$/u)
    if (annotation) {
        const q = annotation[1]!
        const items = ParameterTypeNames.filter(t => t.startsWith(q) && t !== q).map(text => ({ text, tooltip: '参数类型' }))
        return items.length ? { from: cursor - q.length, to: cursor, items } : null
    }
    const head = body.match(ExprStart)
    if (head) return expression(text, cursor, body, head[0].length, force)
    const first = body.match(Ident)?.[0] ?? ''
    if (Keywords.includes(first)) return null

    // 控制台命令：与输入框共用命令树
    // 已闭合的插值占一个值。遮住其中的空格和引号，保留后续参数的替换位置。
    const command = body.replace(/(?<!\\)\$\{(?:[^}"']|"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')*\}/g, m => '…'.repeat(m.length))
    const items = dispatcher.suggestions(command, src)
    if (!items.length) return null
    const start = Math.min(...items.map(i => i.start))
    return {
        from: base + start,
        to: cursor,
        items: items.filter(i => i.start === start).map(i => ({ text: i.text, tooltip: i.tooltip, grade: i.grade, continues: i.continues })),
    }
}
