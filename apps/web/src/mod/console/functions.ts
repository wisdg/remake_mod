/** 控制台函数的名称与调用参数；脚本语言本身见 script.ts */
import type { Value } from './script'

/** 与 function 的子命令同名的名称不能用作函数名 */
export const Reserved = ['list', 'show', 'edit', 'delete', 'syntax'] as const
export const isValidName = (name: string) => /^[\p{L}\p{N}_.\-/]+$/u.test(name) && !(Reserved as readonly string[]).includes(name)

/** 调用参数：`名称=值 名称="带 空格 的值"`；数字、true/false 按其类型传入，其余为字符串 */
export function parseArgs(input: string): Record<string, Value> {
    const args: Record<string, Value> = {}
    const re = /\s*([^\s="']+)=("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|\S*)/y
    let pos = 0
    input = input.trimEnd()
    while (pos < input.length) {
        re.lastIndex = pos
        const m = re.exec(input)
        if (!m) throw new Error(`参数应写成 名称=值：${input.slice(pos).trim()}`)
        const raw = m[2]!
        args[m[1]!] = /^["']/.test(raw) ? raw.slice(1, -1).replace(/\\(.)/g, '$1') : /^-?\d+(\.\d+)?$/.test(raw) ? Number(raw) : raw === 'true' ? true : raw === 'false' ? false : raw
        pos = re.lastIndex
    }
    return args
}

/** function syntax 的内容 */
export const Syntax = `函数 = 一段脚本。function edit <名称> 打开编辑器；function <名称> [参数名=值 …] 执行。
  # 注释                      整行注释
  param 年数 = 10           参数；有默认值可省略，没有则必填。调用：function 名称 年数=5
  let n = 3                 局部变量；n += 1 等赋值：= += -= *= /= %=
  global 计数 = 0           全局变量，跨调用保留（var 命令可查看）
  if 颜值 > 5 && !has_talent("魔法棒") {  ...  } else if ... {  ...  } else {  ...  }
  while age < 18 {  ...  }
  for i in 1..5 {  ...  }   范围含两端；也可遍历列表 ["a", "b"] 与字符串
  repeat 3 {  ...  }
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
