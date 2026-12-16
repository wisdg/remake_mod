/** 函数签名是脚本语言和命令树之间的接口。解析、检查、补全和执行都读取同一份声明。 */
import { achievement, chara, event, talent } from './arguments'
import { quote, StringReader, type ArgumentType, type SuggestionsBuilder } from './brigadier'
import { rank } from './pinyin'
import { parseProgram, primitiveTypes, type ParameterTypes, type Program, type Value } from './script'

/** 与 function 的子命令同名的名称不能用作函数名 */
export const Reserved = ['list', 'show', 'edit', 'delete', 'syntax'] as const
export const isValidName = (name: string) => /^[\p{L}\p{N}_.\-/]+$/u.test(name) && !(Reserved as readonly string[]).includes(name)

/** 数据参数通过对应命令的解析器转成 id，插值时即使名称含空格或重名也能直接传给命令。 */
const references = new Map<string, ArgumentType<number | 'unique'>>([
    ['talent', talent()],
    ['event', event()],
    ['achievement', achievement()],
    ['chara', chara()],
])
const types: ParameterTypes = { ...primitiveTypes }
for (const [name, type] of references) {
    types[name] = value => {
        if (typeof value !== 'string' && typeof value !== 'number') throw new Error('应为名称或 id')
        const reader = new StringReader(quote(String(value)))
        return type.parse(reader)
    }
}
export const ParameterTypeNames = Object.keys(types)

// 连续输入时缓存最近一次的解析结果。以源码为准，保存后立即生效。
let last: { script: string; program: Program } | undefined
export function compileFunction(script: string) {
    if (last?.script === script) return last.program
    const program = parseProgram(script, types)
    last = { script, program }
    return program
}

export function signature(script: string) {
    try {
        return compileFunction(script).params.map(p => p.name + (p.def ? '?' : '') + (p.type ? ':' + p.type : '')).join(' ')
    } catch {
        return '（有语法错误）'
    }
}

function literal(raw: string): Value {
    if (/^-?\d+(\.\d+)?$/.test(raw)) return Number(raw)
    if (raw === 'true' || raw === 'false') return raw === 'true'
    return raw
}

/** 补全时保留光标所在的末项；其余各项的读取和执行完全一致。 */
function readArgs(reader: StringReader, completing = false) {
    const args: Record<string, Value> = Object.create(null)
    const ranges: [number, number][] = []
    for (;;) {
        reader.skipWhitespace()
        const start = reader.cursor
        if (!reader.canRead()) return { args, ranges, start }
        const match = /^([\p{L}_][\p{L}\p{N}_]*)=/u.exec(reader.remaining)
        if (!match) {
            if (completing) return { args, ranges, start }
            throw reader.error(`参数应写成 名称=值：${reader.remaining.trim()}`)
        }
        const name = match[1]!
        if (Object.hasOwn(args, name)) throw reader.error(`参数 ${name} 重复填写`)
        reader.cursor += match[0].length
        const valueStart = reader.cursor
        const quoted = reader.peek() === '"' || reader.peek() === "'"
        let value: Value
        if (quoted) {
            try {
                value = reader.readQuoted()
            } catch (e) {
                if (completing) return { args, ranges, start: valueStart, name }
                throw e
            }
        } else {
            value = literal(reader.readUnquoted())
        }
        if (!reader.canRead() && completing) return { args, ranges, start: valueStart, name }
        if (reader.cursor === valueStart) throw reader.error(`请填写参数 ${name} 的值（空字符串写作 ""）`)
        if (reader.canRead() && !reader.atWhitespace()) throw reader.error('参数之间需要空格')
        args[name] = value
        ranges.push([start, reader.cursor])
    }
}

function suggestArgs(b: SuggestionsBuilder, script: string) {
    let program: Program
    let input: ReturnType<typeof readArgs>
    try {
        program = compileFunction(script)
        input = readArgs(new StringReader(b.remaining), true)
    } catch {
        return
    }
    const current = b.at(input.start)
    if (input.name) {
        const param = program.params.find(p => p.name === input.name)
        if (!param) return
        const def = param.defaultText
        if (param.type === 'boolean' || (!param.type && (def === 'true' || def === 'false'))) {
            for (const v of ['true', 'false'])
                if (v.startsWith(current.remainingLower)) current.suggest(v, { tooltip: v === def ? '默认值' : '布尔值' })
        } else if (param.type) {
            references.get(param.type)?.suggest?.(current)
        }
        return
    }

    const choices = program.params
        .filter(p => !Object.hasOwn(input.args, p.name))
        .map(p => ({ ...p, score: rank(current.remaining, p.name) }))
        .filter(p => p.score >= 0)
        .sort((a, b) => a.score - b.score || Number(!!a.def) - Number(!!b.def))
    for (const p of choices) {
        const hint = p.def ? `可选 · 默认 ${p.defaultText}` : '必填'
        current.suggest(p.name + '=', { tooltip: p.type ? `${p.type} · ${hint}` : hint })
    }
}

export function functionArgs(scriptOf: (name: string) => string): ArgumentType<Record<string, Value>> {
    return {
        parse: reader => readArgs(reader).args,
        split: text => readArgs(new StringReader(text)).ranges,
        suggest: b => suggestArgs(b, scriptOf(b.context.get('函数'))),
    }
}

/** function syntax 的内容 */
export const Syntax = `函数 = 一段脚本。function edit <名称> 打开编辑器；function <名称> [参数名=值 …] 执行。
编辑器：Ctrl+S 保存，Ctrl+空格 补全，Tab 采纳或缩进两空格，Shift+Tab 反缩进。选中多行可一起调整。
块头与右花括号分别占一行。在 {} 之间按 Enter 展开，例如：
  param 天赋: talent
  if 页面 == "pick" {
    pick add \${天赋}
  }
调用：function 名称 天赋=魔法棒。输入 天赋=mfb 后可按 Tab 补全。
  # 注释                      整行注释
  param 年数 = 10           参数；有默认值可省略，没有则必填。调用：function 名称 年数=5（函数名后按空格，Tab 补全参数名）
  参数写在顶层，名称不能重复。可选标注：${ParameterTypeNames.join(' ')}。数据名称会转为 id（chara 也可用 unique）。
  param 提示: boolean = true  调用时每个参数只填一次。传空字符串写 名字=""。字符串 "3" 和数字 3 不同。
  let n = 3                 局部变量；n += 1 等赋值：= += -= *= /= %=
  global 计数 = 0           全局变量，跨调用保留（var 命令可查看）
  if 颜值 > 5 && !has_talent("魔法棒") {   分支之间用 } else if 条件 { 或 } else {
  while age < 18 {
  for i in 1..5 {           范围含两端；也可遍历列表 ["a", "b"] 与字符串
  repeat 3 {
  break / continue / return
  life next \${n}            其余行都是控制台命令；\${表达式} 先求值再替换（\\\${ 为字面量）
表达式：数字 字符串"…" true/false 列表[a, b] 下标xs[0] 范围a..b 括号 - ! + - * / % ** == != < <= > >= && || 函数f(x)
  字符串加任何值是拼接；0 "" [] false 为假
游戏状态（只读）：age/年龄 life/生命 charm/颜值 intelligence/智力 strength/体质 money/家境 spirit/快乐
  years/已活年数 page/页面 left/剩余点数 times/重开次数
函数：has_talent(名称) has_event(事件) has_achievement(名称) rand(a,b) chance(p) pick(列表) min max abs floor ceil round len str num join
页面特定的命令（life、alloc，名人页的 pick add / pick refresh）必须写在 if 页面 == "play" { … } 之内（page 同义）：
  这样编辑器才知道它面向哪个页面，补全与检查才准确；页面名与 goto 一致（idle mode chara pick alloc play summary achv thanks）。
  条件可用 || 并列多个页面；else 分支不提供页面信息。
错误会中止整个调用并指出行号；一次调用最多 200000 步、10000 条命令。`
