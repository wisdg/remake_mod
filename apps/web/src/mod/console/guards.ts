/**
 * 页面守卫：页面特定的命令（life、alloc、名人页的 pick add 等）必须写在
 * `if 页面 == "play" { … }`（或 page == "…"）之内，这样编辑器才知道它面向哪个页面。
 * 这里从 if 条件里读出“此处页面只可能是哪些”。
 */
import { BlockHead, parseExpr, ScriptError, type Expr } from './script'

const PageVars = ['页面', 'page']

/** 单个条件推出的页面集合；读不出返回 undefined */
function pagesOf(e: Expr): string[] | undefined {
    if (e.t !== 'bin') return undefined
    if (e.op === '==') {
        const [a, b] = [e.l, e.r]
        const pair = a.t === 'var' && b.t === 'lit' ? [a, b] : b.t === 'var' && a.t === 'lit' ? [b, a] : null
        if (pair && pair[0]!.t === 'var' && PageVars.includes(pair[0]!.name) && pair[1]!.t === 'lit' && typeof pair[1]!.v === 'string') return [pair[1]!.v]
        return undefined
    }
    const l = pagesOf(e.l)
    const r = pagesOf(e.r)
    if (e.op === '||') return l && r ? [...new Set([...l, ...r])] : undefined
    if (e.op === '&&') return l && r ? l.filter(p => r.includes(p)) : (l ?? r)
    return undefined
}

/** 一串外层条件（都成立）限定的页面；没有限定返回 undefined */
export function guardPages(conds: Expr[]): string[] | undefined {
    let pages: string[] | undefined
    for (const c of conds) {
        const p = pagesOf(c)
        if (p) pages = pages ? pages.filter(x => p.includes(x)) : p
    }
    return pages
}

const tryParse = (s: string): Expr | null => {
    try {
        return parseExpr(s)
    } catch (e) {
        if (e instanceof ScriptError) return null
        throw e
    }
}

export interface Block {
    /** if：if 或 else if 块；else：else 块；loop：while / for / repeat */
    kind: 'if' | 'else' | 'loop'
    /** if 块的条件（读不出为 null） */
    guard: Expr | null
}

/**
 * 光标（offset）所在位置外层的块，由外向内。按行扫描块结构，不要求脚本语法完整——
 * 编辑中途 { 没闭合、表达式写了一半都不影响。
 */
export function openBlocks(text: string, offset: number): Block[] {
    const stack: Block[] = []
    for (const raw of text.slice(0, offset).split('\n').slice(0, -1)) {
        const t = raw.trim()
        let m: RegExpMatchArray | null
        if (!t || t.startsWith('#')) continue
        if ((m = t.match(BlockHead.elseIf))) {
            stack.pop()
            stack.push({ kind: 'if', guard: tryParse(m[1]!) })
        } else if (BlockHead.else.test(t)) {
            stack.pop()
            stack.push({ kind: 'else', guard: null })
        } else if (t === '}') stack.pop()
        else if ((m = t.match(BlockHead.if))) stack.push({ kind: 'if', guard: tryParse(m[1]!) })
        else if (BlockHead.while.test(t) || BlockHead.for.test(t) || BlockHead.repeat.test(t)) stack.push({ kind: 'loop', guard: null })
    }
    return stack
}

/** 外层 if 的条件（else 分支只知道“不是前面那些”，不提供页面信息） */
export const blockGuards = (text: string, offset: number): Expr[] =>
    openBlocks(text, offset)
        .map(b => b.guard)
        .filter((e): e is Expr => e !== null)
