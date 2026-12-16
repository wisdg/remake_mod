/**
 * 函数脚本语言：控制台命令之上的一层“特化的 JS”——只有写自动化脚本需要的那部分。
 *
 *   # 注释（整行）
 *   param 年数 = 10            参数：调用时 function 名 年数=5；有默认值则可省略
 *   let n = 3                  局部变量（整个函数调用内有效）
 *   n += 1                     赋值：= += -= *= /= %=
 *   global 计数 = 0            全局变量：跨调用保留；读取时与局部变量同名则取局部
 *   if 颜值 > 5 && !has_talent("魔法棒") {
 *       say "颜值高"
 *   } else if n == 3 {
 *       ...
 *   } else {
 *       ...
 *   }
 *   while age < 18 { life next }
 *   for i in 1..5 { say ${i} }         范围 a..b 含两端；也可遍历列表 ["a", "b"] 与字符串
 *   repeat 3 { life next }
 *   break / continue / return
 *   life next ${n}             其余行都是控制台命令；${表达式} 先求值再替换（\${ 表示字面量）
 *
 * 表达式：数字、字符串（"…" 或 '…'）、true/false、列表 [a, b]、下标 xs[0]、范围 a..b、
 * 括号、一元 - !、算术 + - * / % **、比较 == != < <= > >=、逻辑 && ||（短路）、函数调用 f(x)。
 * 字符串 + 任何值是拼接；0、""、空列表、false 为假。
 *
 * 本文件与控制台命令、游戏状态无关；环境（只读变量、内置函数、执行命令）由 Host 提供。
 */

export type Value = number | string | boolean | Value[]

export class ScriptError extends Error {
    constructor(
        message: string,
        /** 脚本中的行号（从 1 起） */
        readonly line?: number,
    ) {
        super(message)
    }
}

/* ---------- 词法 ---------- */

interface Token {
    k: 'num' | 'str' | 'id' | 'op' | 'eof'
    v: string
    pos: number
}
const Ops = ['**', '..', '==', '!=', '<=', '>=', '&&', '||', '+', '-', '*', '/', '%', '<', '>', '!', '(', ')', '[', ']', ',']
const Escapes: Record<string, string> = { n: '\n', t: '\t', r: '\r' }

function tokenize(src: string): Token[] {
    const out: Token[] = []
    let i = 0
    while (i < src.length) {
        const c = src[i]!
        if (/\s/.test(c)) {
            i++
            continue
        }
        const rest = src.slice(i)
        let m: RegExpMatchArray | null
        if ((m = rest.match(/^\d+(?:\.\d+)?/))) {
            out.push({ k: 'num', v: m[0], pos: i })
            i += m[0].length
        } else if (c === '"' || c === "'") {
            let j = i + 1
            let s = ''
            for (; j < src.length && src[j] !== c; j++) {
                if (src[j] === '\\' && j + 1 < src.length) {
                    j++
                    s += Escapes[src[j]!] ?? src[j]!
                } else s += src[j]
            }
            if (j >= src.length) throw new ScriptError(`字符串没有结束引号：${src.slice(i)}`)
            out.push({ k: 'str', v: s, pos: i })
            i = j + 1
        } else if ((m = rest.match(/^[\p{L}_][\p{L}\p{N}_]*/u))) {
            out.push({ k: 'id', v: m[0], pos: i })
            i += m[0].length
        } else {
            const op = Ops.find(o => rest.startsWith(o))
            if (!op) throw new ScriptError(`无法识别的字符 “${c}”`)
            out.push({ k: 'op', v: op, pos: i })
            i += op.length
        }
    }
    out.push({ k: 'eof', v: '', pos: src.length })
    return out
}

/* ---------- 表达式语法 ---------- */

export type Expr =
    | { t: 'lit'; v: Value }
    | { t: 'list'; items: Expr[] }
    | { t: 'var'; name: string }
    | { t: 'un'; op: '-' | '!'; e: Expr }
    | { t: 'bin'; op: string; l: Expr; r: Expr }
    | { t: 'call'; name: string; args: Expr[] }
    | { t: 'index'; e: Expr; i: Expr }

/** 左右结合力：左小于右为左结合 */
const Binding: Record<string, [number, number]> = {
    '||': [1, 2],
    '&&': [3, 4],
    '==': [5, 6],
    '!=': [5, 6],
    '<': [7, 8],
    '<=': [7, 8],
    '>': [7, 8],
    '>=': [7, 8],
    '..': [9, 10],
    '+': [11, 12],
    '-': [11, 12],
    '*': [13, 14],
    '/': [13, 14],
    '%': [13, 14],
    '**': [18, 17],
}
const UnaryBinding = 15
export const Keywords = ['let', 'global', 'param', 'if', 'else', 'while', 'for', 'in', 'repeat', 'break', 'continue', 'return', 'true', 'false']

export function parseExpr(src: string): Expr {
    const toks = tokenize(src)
    let p = 0
    const peek = () => toks[p]!
    const eat = (v: string) => {
        if (peek().k !== 'op' || peek().v !== v) return false
        p++
        return true
    }
    const expect = (v: string) => {
        if (!eat(v)) throw new ScriptError(`应为 “${v}”，却是 “${peek().v || '结尾'}”：${src}`)
    }
    const primary = (): Expr => {
        const t = toks[p++]!
        if (t.k === 'num') return { t: 'lit', v: Number(t.v) }
        if (t.k === 'str') return { t: 'lit', v: t.v }
        if (t.k === 'id') {
            if (t.v === 'true' || t.v === 'false') return { t: 'lit', v: t.v === 'true' }
            if (Keywords.includes(t.v)) throw new ScriptError(`“${t.v}” 是关键字，不能用在表达式里`)
            if (eat('(')) {
                const args: Expr[] = []
                if (!eat(')')) {
                    do args.push(expr(0))
                    while (eat(','))
                    expect(')')
                }
                return { t: 'call', name: t.v, args }
            }
            return { t: 'var', name: t.v }
        }
        if (t.k === 'op') {
            if (t.v === '(') {
                const e = expr(0)
                expect(')')
                return e
            }
            if (t.v === '[') {
                const items: Expr[] = []
                if (!eat(']')) {
                    do items.push(expr(0))
                    while (eat(','))
                    expect(']')
                }
                return { t: 'list', items }
            }
            if (t.v === '-' || t.v === '!') return { t: 'un', op: t.v, e: expr(UnaryBinding) }
        }
        throw new ScriptError(`表达式不完整或有多余的 “${t.v || '结尾'}”：${src}`)
    }
    const expr = (min: number): Expr => {
        let left = primary()
        for (;;) {
            if (peek().k === 'op' && peek().v === '[') {
                p++
                const i = expr(0)
                expect(']')
                left = { t: 'index', e: left, i }
                continue
            }
            const t = peek()
            const bp = t.k === 'op' ? Binding[t.v] : undefined
            if (!bp || bp[0] < min) break
            p++
            left = { t: 'bin', op: t.v, l: left, r: expr(bp[1]) }
        }
        return left
    }
    const e = expr(0)
    if (peek().k !== 'eof') throw new ScriptError(`多余的 “${peek().v}”：${src}`)
    return e
}

/* ---------- 值 ---------- */

export const truthy = (v: Value): boolean => (Array.isArray(v) ? v.length > 0 : !!v)
export function show(v: Value): string {
    if (Array.isArray(v)) return v.map(show).join(' ')
    return String(v)
}
const typeName = (v: Value) => (Array.isArray(v) ? '列表' : typeof v === 'number' ? '数字' : typeof v === 'string' ? '字符串' : '布尔')
const same = (a: Value, b: Value): boolean =>
    Array.isArray(a) && Array.isArray(b) ? a.length === b.length && a.every((x, i) => same(x, b[i]!)) : a === b
const MaxRange = 100000

/** 变量与函数的查找环境 */
export interface Env {
    get(name: string): Value
    call(name: string, args: Value[]): Value
}

export function evalExpr(e: Expr, env: Env): Value {
    switch (e.t) {
        case 'lit':
            return e.v
        case 'list':
            return e.items.map(i => evalExpr(i, env))
        case 'var':
            return env.get(e.name)
        case 'call':
            return env.call(
                e.name,
                e.args.map(a => evalExpr(a, env)),
            )
        case 'un': {
            const v = evalExpr(e.e, env)
            if (e.op === '!') return !truthy(v)
            if (typeof v !== 'number') throw new ScriptError(`负号只能用于数字，不能用于${typeName(v)}`)
            return -v
        }
        case 'index': {
            const v = evalExpr(e.e, env)
            const i = evalExpr(e.i, env)
            if (typeof i !== 'number' || !Number.isInteger(i)) throw new ScriptError('下标应为整数')
            if (!Array.isArray(v) && typeof v !== 'string') throw new ScriptError(`${typeName(v)}不能取下标`)
            if (i < 0 || i >= v.length) throw new ScriptError(`下标 ${i} 超出范围（长度 ${v.length}）`)
            return v[i]!
        }
        case 'bin': {
            if (e.op === '&&') {
                const l = evalExpr(e.l, env)
                return truthy(l) ? truthy(evalExpr(e.r, env)) : false
            }
            if (e.op === '||') {
                const l = evalExpr(e.l, env)
                return truthy(l) ? true : truthy(evalExpr(e.r, env))
            }
            const l = evalExpr(e.l, env)
            const r = evalExpr(e.r, env)
            return binary(e.op, l, r)
        }
    }
}

function binary(op: string, l: Value, r: Value): Value {
    switch (op) {
        case '==':
            return same(l, r)
        case '!=':
            return !same(l, r)
        case '+':
            if (typeof l === 'number' && typeof r === 'number') return l + r
            if (Array.isArray(l) && Array.isArray(r)) return [...l, ...r]
            if (typeof l === 'string' || typeof r === 'string') return show(l) + show(r)
            break
        case '<':
        case '<=':
        case '>':
        case '>=': {
            if ((typeof l === 'number' && typeof r === 'number') || (typeof l === 'string' && typeof r === 'string'))
                return op === '<' ? l < r : op === '<=' ? l <= r : op === '>' ? l > r : l >= r
            throw new ScriptError(`${typeName(l)}与${typeName(r)}不能比较大小`)
        }
        case '..': {
            if (typeof l !== 'number' || typeof r !== 'number' || !Number.isInteger(l) || !Number.isInteger(r)) throw new ScriptError('范围的两端应为整数')
            if (Math.abs(r - l) >= MaxRange) throw new ScriptError(`范围过大（最多 ${MaxRange} 项）`)
            const out: number[] = []
            for (let i = l; l <= r ? i <= r : i >= r; l <= r ? i++ : i--) out.push(i)
            return out
        }
    }
    if (typeof l === 'number' && typeof r === 'number') {
        switch (op) {
            case '-':
                return l - r
            case '*':
                return l * r
            case '/':
                if (r === 0) throw new ScriptError('除以 0')
                return l / r
            case '%':
                if (r === 0) throw new ScriptError('对 0 取余')
                return l % r
            case '**':
                return l ** r
        }
    }
    throw new ScriptError(`${typeName(l)}与${typeName(r)}不能做 ${op} 运算`)
}

/** 内置函数 */
export const builtins: Record<string, (...a: Value[]) => Value> = {
    rand(a, b) {
        if (typeof a !== 'number' || typeof b !== 'number') throw new ScriptError('rand(a, b) 需要两个整数')
        const lo = Math.ceil(Math.min(a, b))
        const hi = Math.floor(Math.max(a, b))
        return lo + Math.floor(Math.random() * (hi - lo + 1))
    },
    chance(p) {
        if (typeof p !== 'number') throw new ScriptError('chance(p) 需要概率（0~1）')
        return Math.random() < p
    },
    min: (...a) => reduceNums('min', a, Math.min),
    max: (...a) => reduceNums('max', a, Math.max),
    abs: a => num1('abs', a, Math.abs),
    floor: a => num1('floor', a, Math.floor),
    ceil: a => num1('ceil', a, Math.ceil),
    round: a => num1('round', a, Math.round),
    len(a) {
        if (typeof a === 'string' || Array.isArray(a)) return a.length
        throw new ScriptError('len(x) 只能用于字符串或列表')
    },
    str: a => show(a ?? ''),
    num(a) {
        const n = typeof a === 'number' ? a : typeof a === 'string' && a.trim() !== '' ? Number(a) : NaN
        if (Number.isNaN(n)) throw new ScriptError(`无法转成数字：${show(a ?? '')}`)
        return n
    },
    join(xs, sep = ' ') {
        if (!Array.isArray(xs)) throw new ScriptError('join(列表, 分隔符)')
        return xs.map(show).join(show(sep))
    },
    pick(xs) {
        if (!Array.isArray(xs) || !xs.length) throw new ScriptError('pick(列表) 需要非空列表')
        return xs[Math.floor(Math.random() * xs.length)]!
    },
}
function num1(name: string, a: Value | undefined, f: (n: number) => number) {
    if (typeof a !== 'number') throw new ScriptError(`${name}(x) 需要数字`)
    return f(a)
}
function reduceNums(name: string, a: Value[], f: (...n: number[]) => number) {
    const xs = a.length === 1 && Array.isArray(a[0]) ? a[0] : a
    if (!xs.length || xs.some(x => typeof x !== 'number')) throw new ScriptError(`${name}(…) 需要数字（或数字列表）`)
    return f(...(xs as number[]))
}

/* ---------- 语句 ---------- */

/** 命令模板：字面文字与 ${表达式} 交替 */
export type Part = string | Expr
/** 参数的声明、调用提示、检查和执行共用这份信息。宿主可扩展参数类型。 */
export interface Parameter {
    name: string
    line: number
    type?: string
    def?: Expr
    defaultText?: string
}

export type ParameterTypes = Record<string, (value: Value) => Value>
export const primitiveTypes: ParameterTypes = {
    number(v) {
        if (typeof v !== 'number' || !Number.isFinite(v)) throw new Error('应为数字')
        return v
    },
    boolean(v) {
        if (typeof v !== 'boolean') throw new Error('应为 true 或 false')
        return v
    },
    string(v) {
        if (typeof v !== 'string') throw new Error('应为字符串（数字和布尔值请加引号）')
        return v
    },
}

function parameterValue(p: Parameter, value: Value, types: ParameterTypes) {
    if (!p.type) return value
    try {
        return types[p.type]!(value)
    } catch (e) {
        throw new ScriptError(`参数 ${p.name}（${p.type}）：${(e as Error).message}`, p.line)
    }
}

export type Stmt = { line: number } & (
    | { t: 'let' | 'global'; name: string; e: Expr }
    | { t: 'assign'; name: string; op: string; e: Expr }
    | ({ t: 'param' } & Parameter)
    | { t: 'if'; branches: { cond: Expr; body: Stmt[] }[]; otherwise?: Stmt[] }
    | { t: 'while'; cond: Expr; body: Stmt[] }
    | { t: 'for'; name: string; iter: Expr; body: Stmt[] }
    | { t: 'repeat'; n: Expr; body: Stmt[] }
    | { t: 'break' | 'continue' | 'return' }
    | { t: 'cmd'; parts: Part[] }
)

export interface Program {
    body: Stmt[]
    /** 顶层声明的参数。保留默认表达式原文，供调用提示使用，无需求值。 */
    params: Parameter[]
    types: ParameterTypes
}

const Ident = '[\\p{L}_][\\p{L}\\p{N}_]*'
const re = (s: string) => new RegExp(s, 'u')
const reLet = re(`^(let|global)\\s+(${Ident})\\s*=(?!=)\\s*(.+)$`)
const reParam = re(`^param\\s+(${Ident})(?:\\s*:\\s*(${Ident}))?(?:\\s*=(?!=)\\s*(.+))?$`)
const reAssign = re(`^(${Ident})\\s*(\\+=|-=|\\*=|/=|%=|=(?!=))\\s*(.+)$`)
/** 解析器、编辑器缩进和页面守卫扫描使用完全相同的块头语法。 */
export const BlockHead = {
    if: /^if\s+(.+?)\s*\{$/,
    elseIf: /^\}\s*else\s+if\s+(.+?)\s*\{$/,
    else: /^\}\s*else\s*\{$/,
    while: /^while\s+(.+?)\s*\{$/,
    repeat: /^repeat\s+(.+?)\s*\{$/,
    for: re(`^for\\s+(${Ident})\\s+in\\s+(.+?)\\s*\\{$`),
}

const checkName = (name: string) => {
    if (Keywords.includes(name)) throw new ScriptError(`“${name}” 是关键字，不能作变量名`)
    return name
}

/** 命令行拆成字面文字与 ${表达式}；\${ 表示字面量 */
function template(text: string): Part[] {
    const parts: Part[] = []
    let lit = ''
    for (let i = 0; i < text.length; i++) {
        if (text[i] === '\\' && text.startsWith('${', i + 1)) {
            lit += '${'
            i += 2
        } else if (text.startsWith('${', i)) {
            let j = i + 2
            let quote = ''
            for (; j < text.length; j++) {
                const c = text[j]!
                if (quote) {
                    if (c === '\\') j++
                    else if (c === quote) quote = ''
                } else if (c === '"' || c === "'") quote = c
                else if (c === '}') break
            }
            if (j >= text.length) throw new ScriptError(`\${ 没有对应的 }：${text.slice(i)}`)
            if (lit) parts.push(lit)
            lit = ''
            parts.push(parseExpr(text.slice(i + 2, j)))
            i = j
        } else lit += text[i]
    }
    if (lit) parts.push(lit)
    return parts
}

/** 解析脚本；语法错误抛出带行号的 ScriptError */
export function parseProgram(text: string, types: ParameterTypes = primitiveTypes): Program {
    const lines = text.split(/\r?\n/)
    const params = new Map<string, Parameter>()
    let i = 0
    let loops = 0
    const at = <T>(no: number, f: () => T): T => {
        try {
            return f()
        } catch (e) {
            if (e instanceof ScriptError && e.line === undefined) throw new ScriptError(e.message, no)
            throw e
        }
    }

    /** 解析一个块，直到遇到以 } 开头的行（返回它）或文件结尾 */
    const block = (nested: boolean): { body: Stmt[]; closer?: string; closerLine?: number } => {
        const body: Stmt[] = []
        while (i < lines.length) {
            const no = i + 1
            const t = lines[i++]!.trim()
            if (!t || t.startsWith('#')) continue
            if (t.startsWith('}')) {
                if (!nested) throw new ScriptError('多余的 }', no)
                return { body, closer: t, closerLine: no }
            }
            body.push(at(no, () => statement(t, no, nested)))
        }
        if (nested) throw new ScriptError('缺少 }：有块没有结束', lines.length)
        return { body }
    }
    /** 块体：必须由单独一行的 } 结束 */
    const closed = (header: number, loop = false) => {
        if (loop) loops++
        const r = block(true)
        if (loop) loops--
        if (r.closer !== '}') throw new ScriptError(`第 ${header} 行开头的块应以单独一行 } 结束`, r.closerLine)
        return r.body
    }

    const statement = (t: string, line: number, nested: boolean): Stmt => {
        let m: RegExpMatchArray | null
        if (t === 'break' || t === 'continue') {
            if (!loops) throw new ScriptError(`${t} 只能用在 while / for / repeat 里`)
            return { t, line }
        }
        if (t === 'return') return { t, line }
        if ((m = t.match(reLet))) return { t: m[1] as 'let' | 'global', name: checkName(m[2]!), e: parseExpr(m[3]!), line }
        if ((m = t.match(reParam))) {
            const name = checkName(m[1]!)
            const type = m[2]
            if (type && !Object.hasOwn(types, type)) throw new ScriptError(`未知参数类型 ${type}（可用：${Object.keys(types).join('、')}）`)
            const def = m[3] ? parseExpr(m[3]) : undefined
            const param = { name, type, def, defaultText: m[3], line }
            if (def?.t === 'lit') parameterValue(param, def.v, types)
            if (!nested) {
                if (params.has(name)) throw new ScriptError(`重复声明参数 ${name}`)
                params.set(name, param)
            }
            return { t: 'param', ...param }
        }
        if (/^param(?:\s|$)/.test(t)) throw new ScriptError('参数应写成 param 名称[: 类型] [= 默认值]')
        if ((m = t.match(BlockHead.if))) {
            const branches: { cond: Expr; body: Stmt[] }[] = []
            let otherwise: Stmt[] | undefined
            let cond: Expr = parseExpr(m[1]!)
            for (;;) {
                const r = block(true)
                branches.push({ cond, body: r.body })
                if (r.closer === '}') break
                const c = r.closer!
                let e: RegExpMatchArray | null
                if (BlockHead.else.test(c)) {
                    otherwise = closed(r.closerLine!)
                    break
                }
                if ((e = c.match(BlockHead.elseIf))) cond = at(r.closerLine!, () => parseExpr(e![1]!))
                else throw new ScriptError(`块的结尾应为 }、} else {、} else if 条件 {，而不是 ${c}`, r.closerLine)
            }
            return { t: 'if', branches, otherwise, line }
        }
        if ((m = t.match(BlockHead.while))) return { t: 'while', cond: parseExpr(m[1]!), body: closed(line, true), line }
        if ((m = t.match(BlockHead.repeat))) return { t: 'repeat', n: parseExpr(m[1]!), body: closed(line, true), line }
        if ((m = t.match(BlockHead.for))) return { t: 'for', name: checkName(m[1]!), iter: parseExpr(m[2]!), body: closed(line, true), line }
        if ((m = t.match(reAssign))) return { t: 'assign', name: m[1]!, op: m[2]!, e: parseExpr(m[3]!), line }
        if (/^(if|while|for|repeat|else)\b/.test(t) && t.endsWith('{')) throw new ScriptError(`无法理解的 ${t.split(/\s/)[0]} 语句：${t}`)
        return { t: 'cmd', parts: template(t), line }
    }

    const body = block(false).body
    return { body, params: [...params.values()], types }
}

/** 遍历脚本中所有命令行（用于静态检查）；guards 为其外层 if 分支的条件（else 分支不提供条件） */
export function eachCommand(program: Program, f: (parts: Part[], line: number, guards: Expr[]) => void) {
    const walk = (body: Stmt[], guards: Expr[]) => {
        for (const s of body) {
            if (s.t === 'cmd') f(s.parts, s.line, guards)
            else if (s.t === 'if') {
                s.branches.forEach(b => walk(b.body, [...guards, b.cond]))
                if (s.otherwise) walk(s.otherwise, guards)
            } else if (s.t === 'while' || s.t === 'for' || s.t === 'repeat') walk(s.body, guards)
        }
    }
    walk(program.body, [])
}

/* ---------- 执行 ---------- */

export interface Host {
    /** 执行一条控制台命令；失败时抛出 */
    command(text: string, line: number): void
    /** 只读变量（每次引用时求值） */
    vars: Record<string, () => Value>
    /** 内置函数之外的函数 */
    fns: Record<string, (...args: Value[]) => Value>
}
export interface Budget {
    steps: number
}
export const MaxSteps = 200000

type Flow = 'next' | 'break' | 'continue' | 'return'

/** 先检查整个调用，避免执行到函数中途才发现缺参。动态默认值仍在声明处求值。 */
export function bindArgs(program: Program, args: Record<string, Value>) {
    const declared = new Set(program.params.map(p => p.name))
    for (const k of Object.keys(args))
        if (!declared.has(k)) throw new ScriptError(declared.size ? `没有参数 ${k}（可用：${[...declared].join('、')}）` : `函数没有声明任何参数（用 param ${k} 声明）`)

    const bound = new Map<string, Value>()
    for (const p of program.params) {
        if (Object.hasOwn(args, p.name)) bound.set(p.name, parameterValue(p, args[p.name]!, program.types))
        else if (!p.def) throw new ScriptError(`缺少参数 ${p.name}（调用时写 ${p.name}=值）`, p.line)
    }
    return bound
}

export function runProgram(
    program: Program,
    { args, host, globals, budget }: { args: Record<string, Value>; host: Host; globals: Map<string, Value>; budget: Budget },
) {
    const bound = bindArgs(program, args)
    const locals = new Map<string, Value>()
    const env: Env = {
        get(name) {
            if (locals.has(name)) return locals.get(name)!
            if (globals.has(name)) return globals.get(name)!
            const v = host.vars[name]
            if (v) return v()
            throw new ScriptError(`未知变量 ${name}`)
        },
        call(name, a) {
            const f = host.fns[name] ?? builtins[name]
            if (!f) throw new ScriptError(`未知函数 ${name}`)
            return f(...a)
        },
    }
    /** 求值：非脚本错误（如读取游戏状态失败）也归为脚本错误 */
    const ev = (e: Expr, line: number): Value => {
        try {
            return evalExpr(e, env)
        } catch (err) {
            if (err instanceof ScriptError) throw new ScriptError(err.message, line)
            throw new ScriptError((err as Error).message, line)
        }
    }
    const assign = (name: string, v: Value, line: number) => {
        if (locals.has(name)) locals.set(name, v)
        else if (globals.has(name)) globals.set(name, v)
        else if (name in host.vars) throw new ScriptError(`${name} 是只读的游戏状态，不能赋值`, line)
        else throw new ScriptError(`变量 ${name} 尚未声明：用 let ${name} = … 声明局部变量，或 global ${name} = … 声明全局变量`, line)
    }

    const run = (body: Stmt[]): Flow => {
        for (const s of body) {
            if (--budget.steps < 0) throw new ScriptError(`脚本执行超过 ${MaxSteps} 步（是否死循环？）`, s.line)
            switch (s.t) {
                case 'let':
                    locals.set(s.name, ev(s.e, s.line))
                    break
                case 'global':
                    globals.set(s.name, ev(s.e, s.line))
                    break
                case 'param': {
                    if (bound.has(s.name)) locals.set(s.name, bound.get(s.name)!)
                    else if (s.def) locals.set(s.name, parameterValue(s, ev(s.def, s.line), program.types))
                    else throw new ScriptError(`缺少参数 ${s.name}（调用时写 ${s.name}=值）`, s.line)
                    break
                }
                case 'assign': {
                    const v = ev(s.e, s.line)
                    if (s.op === '=') assign(s.name, v, s.line)
                    else {
                        const cur = ev({ t: 'var', name: s.name }, s.line)
                        try {
                            assign(s.name, binary(s.op.slice(0, -1), cur, v), s.line)
                        } catch (err) {
                            if (err instanceof ScriptError && err.line === undefined) throw new ScriptError(err.message, s.line)
                            throw err
                        }
                    }
                    break
                }
                case 'if': {
                    let flow: Flow = 'next'
                    const hit = s.branches.find(b => truthy(ev(b.cond, s.line)))
                    if (hit) flow = run(hit.body)
                    else if (s.otherwise) flow = run(s.otherwise)
                    if (flow !== 'next') return flow
                    break
                }
                case 'while':
                    while (truthy(ev(s.cond, s.line))) {
                        if (--budget.steps < 0) throw new ScriptError(`脚本执行超过 ${MaxSteps} 步（是否死循环？）`, s.line)
                        const flow = run(s.body)
                        if (flow === 'break') break
                        if (flow === 'return') return flow
                    }
                    break
                case 'repeat': {
                    const n = ev(s.n, s.line)
                    if (typeof n !== 'number' || !Number.isInteger(n) || n < 0) throw new ScriptError('repeat 后应为非负整数', s.line)
                    for (let k = 0; k < n; k++) {
                        if (--budget.steps < 0) throw new ScriptError(`脚本执行超过 ${MaxSteps} 步（是否死循环？）`, s.line)
                        const flow = run(s.body)
                        if (flow === 'break') break
                        if (flow === 'return') return flow
                    }
                    break
                }
                case 'for': {
                    const it = ev(s.iter, s.line)
                    if (typeof it !== 'string' && !Array.isArray(it)) throw new ScriptError('for 只能遍历列表、字符串或范围（如 1..5）', s.line)
                    for (const x of [...it]) {
                        locals.set(s.name, x)
                        if (--budget.steps < 0) throw new ScriptError(`脚本执行超过 ${MaxSteps} 步（是否死循环？）`, s.line)
                        const flow = run(s.body)
                        if (flow === 'break') break
                        if (flow === 'return') return flow
                    }
                    break
                }
                case 'break':
                case 'continue':
                case 'return':
                    return s.t
                case 'cmd': {
                    const text = s.parts.map(p => (typeof p === 'string' ? p : show(ev(p, s.line)))).join('')
                    host.command(text, s.line)
                    break
                }
            }
        }
        return 'next'
    }
    run(program.body)
}
