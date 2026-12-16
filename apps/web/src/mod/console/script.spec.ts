import { test, expect, describe } from 'vitest'
import { parseExpr, evalExpr, parseProgram, runProgram, builtins, ScriptError, MaxSteps, type Value, type Host, type Env } from './script'

const env = (vars: Record<string, Value> = {}): Env => ({
    get: n => {
        if (!(n in vars)) throw new ScriptError(`未知变量 ${n}`)
        return vars[n]!
    },
    call: (n, a) => {
        if (n === 'double') return (a[0] as number) * 2
        const f = builtins[n]
        if (!f) throw new ScriptError(`未知函数 ${n}`)
        return f(...a)
    },
})
const ev = (src: string, vars?: Record<string, Value>) => evalExpr(parseExpr(src), env(vars))

describe('表达式', () => {
    test('算术与优先级', () => {
        expect(ev('1 + 2 * 3')).toBe(7)
        expect(ev('(1 + 2) * 3')).toBe(9)
        expect(ev('2 ** 3 ** 2')).toBe(512) // 右结合
        expect(ev('-2 ** 2')).toBe(-4) // 一元负号低于乘方
        expect(ev('7 % 4 + 10 / 4')).toBe(5.5)
        expect(ev('1 - 2 - 3')).toBe(-4) // 左结合
    })
    test('比较与逻辑：短路、真值', () => {
        expect(ev('1 < 2 && 2 <= 2 && 3 != 4')).toBe(true)
        expect(ev('false || 0 || "x"')).toBe(true)
        expect(ev('!0 && ![]')).toBe(true)
        // 短路：右侧的未知变量不会被求值
        expect(ev('false && nope')).toBe(false)
        expect(ev('true || nope')).toBe(true)
        expect(() => ev('true && nope')).toThrow('未知变量 nope')
    })
    test('字符串、列表、下标、范围', () => {
        expect(ev('"a" + 1 + true')).toBe('a1true')
        expect(ev('[1, 2] + [3]')).toEqual([1, 2, 3])
        expect(ev('[10, 20, 30][1]')).toBe(20)
        expect(ev('"abc"[2]')).toBe('c')
        expect(ev('1..4')).toEqual([1, 2, 3, 4])
        expect(ev('3..1')).toEqual([3, 2, 1])
        expect(ev('[1, [2]] == [1, [2]]')).toBe(true)
        expect(() => ev('[1][5]')).toThrow('超出范围')
    })
    test('变量与函数；内置函数', () => {
        expect(ev('double(x) + 1', { x: 4 })).toBe(9)
        expect(ev('颜值 + 1', { 颜值: 2 })).toBe(3)
        expect(ev('max(1, 5, 3)')).toBe(5)
        expect(ev('min([4, 2, 9])')).toBe(2)
        expect(ev('len("人生重开")')).toBe(4)
        expect(ev('num("12") + 1')).toBe(13)
        const r = ev('rand(3, 5)') as number
        expect(r >= 3 && r <= 5).toBe(true)
    })
    test('错误信息指出问题', () => {
        expect(() => parseExpr('1 +')).toThrow('表达式不完整')
        expect(() => parseExpr('(1')).toThrow('应为 “)”')
        expect(() => parseExpr('1 2')).toThrow('多余')
        expect(() => parseExpr('"abc')).toThrow('没有结束引号')
        expect(() => parseExpr('let')).toThrow('关键字')
        expect(() => ev('1 / 0')).toThrow('除以 0')
        expect(() => ev('"a" * 2')).toThrow('不能做 * 运算')
        expect(() => ev('"a" < 1')).toThrow('不能比较')
    })
})

/** 运行脚本，返回执行的命令（已展开） */
function run(src: string, { args = {}, vars = {}, globals = new Map<string, Value>() }: { args?: Record<string, Value>; vars?: Record<string, () => Value>; globals?: Map<string, Value> } = {}) {
    const cmds: string[] = []
    const host: Host = { command: t => void cmds.push(t), vars, fns: {} }
    runProgram(parseProgram(src), { args, host, globals, budget: { steps: MaxSteps } })
    return cmds
}

describe('语句', () => {
    test('变量、赋值、命令里的 ${…}；\\${ 是字面量', () => {
        const out = run(`
            # 注释
            let n = 2
            n += 3
            n *= 2
            say 结果 \${n} 与 \${"a" + n} 与 \\\${n}
        `)
        expect(out).toEqual(['say 结果 10 与 a10 与 ${n}'])
    })

    test('if / else if / else', () => {
        const src = (x: number) => `
            let x = ${x}
            if x > 10 {
                say 大
            } else if x > 5 {
                say 中
            } else {
                say 小
            }
        `
        expect(run(src(20))).toEqual(['say 大'])
        expect(run(src(7))).toEqual(['say 中'])
        expect(run(src(1))).toEqual(['say 小'])
    })

    test('while / for / repeat / break / continue', () => {
        expect(run('let i = 0\nwhile i < 3 {\n  say w${i}\n  i += 1\n}')).toEqual(['say w0', 'say w1', 'say w2'])
        expect(run('for i in 1..5 {\n  if i == 2 {\n    continue\n  }\n  if i == 4 {\n    break\n  }\n  say ${i}\n}')).toEqual(['say 1', 'say 3'])
        expect(run('for t in ["魔法棒", "乡间微风"] {\n  say ${t}\n}')).toEqual(['say 魔法棒', 'say 乡间微风'])
        expect(run('repeat 3 {\n  say x\n}')).toEqual(['say x', 'say x', 'say x'])
        // 嵌套循环里的 break 只跳出内层
        expect(run('for i in 1..2 {\n  for j in 1..3 {\n    if j == 2 {\n      break\n    }\n    say ${i}${j}\n  }\n}')).toEqual(['say 11', 'say 21'])
    })

    test('return 结束函数（含在循环里）', () => {
        expect(run('say a\nfor i in 1..9 {\n  if i == 2 {\n    return\n  }\n  say ${i}\n}\nsay 不会到这里')).toEqual(['say a', 'say 1'])
    })

    test('参数：必填、默认值、未知参数', () => {
        const src = 'param 年数 = 3\nparam 名字\nsay ${名字}:${年数}'
        expect(run(src, { args: { 名字: '小明' } })).toEqual(['say 小明:3'])
        expect(run(src, { args: { 名字: '小明', 年数: 9 } })).toEqual(['say 小明:9'])
        expect(() => run(src)).toThrow('缺少参数 名字')
        expect(() => run(src, { args: { 名字: 'x', 别的: 1 } })).toThrow('没有参数 别的（可用：年数、名字）')
        expect(parseProgram(src).params).toMatchObject([
            { name: '年数', defaultText: '3', line: 1 },
            { name: '名字', def: undefined, line: 2 },
        ])
    })

    test('参数类型、声明错误与动态默认值', () => {
        expect(run('param n: number = 3\nparam m:number = n + 1\nsay ${m}')).toEqual(['say 4'])
        expect(() => run('param n: number = "3"')).toThrow('应为数字')
        expect(() => run('param n: number = str(3)')).toThrow('应为数字')
        expect(() => run('param n: number', { args: { n: '3' } })).toThrow('应为数字')
        expect(() => run('param n: boolean', { args: { n: 1 } })).toThrow('true 或 false')
        expect(() => parseProgram('param n: wrong')).toThrow('未知参数类型')
        expect(() => parseProgram('param n\nparam n')).toThrow('重复声明')
        expect(() => parseProgram('param n =')).toThrow('参数应写成')
        expect(() => run('param constructor')).toThrow('缺少参数 constructor')
    })

    test('游戏状态是只读变量；全局变量跨调用保留', () => {
        const vars = { age: () => 18 }
        expect(run('if age >= 18 {\n  say 成年\n}', { vars })).toEqual(['say 成年'])
        expect(() => run('age = 3', { vars })).toThrow('只读')
        const globals = new Map<string, Value>()
        run('global 计数 = 1', { globals })
        run('计数 += 1', { globals })
        expect(globals.get('计数')).toBe(2)
        // 局部同名遮蔽全局
        expect(run('let 计数 = 100\nsay ${计数}', { globals })).toEqual(['say 100'])
        expect(globals.get('计数')).toBe(2)
    })

    test('错误带行号：静态（语法）与运行时', () => {
        const err = (src: string) => {
            try {
                run(src)
            } catch (e) {
                return [(e as ScriptError).line, (e as Error).message] as const
            }
            return null
        }
        expect(err('say a\nif 1 +  {\n  say b\n}')).toEqual([2, expect.stringContaining('表达式不完整')])
        expect(err('if true {\n  say a')).toEqual([2, '缺少 }：有块没有结束'])
        expect(err('say a\n}')).toEqual([2, '多余的 }'])
        expect(err('break')).toEqual([1, 'break 只能用在 while / for / repeat 里'])
        expect(err('say ${1 +}')).toEqual([1, expect.stringContaining('表达式')])
        expect(err('let x = 1\nsay ${y}')).toEqual([2, '未知变量 y'])
        expect(err('x = 1')).toEqual([1, expect.stringContaining('尚未声明')])
        expect(err('let if = 1')).toEqual([1, expect.stringContaining('关键字')])
        expect(err('for i in 5 {\n}')).toEqual([1, expect.stringContaining('for 只能遍历')])
        expect(err('let n = 1\nn += "a"\nlet z = [1] - 1')).toEqual([3, expect.stringContaining('不能做')])
    })

    test('死循环有步数上限', () => {
        expect(() => run('while true {\n}')).toThrow('死循环')
        expect(() => run('repeat 1000000 {\n  let x = 1\n}')).toThrow('死循环')
    })
})
