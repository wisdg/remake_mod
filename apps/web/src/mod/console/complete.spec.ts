import { test, expect, describe, beforeEach, vi } from 'vitest'

vi.hoisted(() => {
    const data = new Map<string, string>([['version', '3.0.0']])
    Object.assign(globalThis, {
        localStorage: {
            getItem: (k: string) => data.get(k) ?? null,
            setItem: (k: string, v: string) => void data.set(k, String(v)),
            removeItem: (k: string) => void data.delete(k),
            clear: () => data.clear(),
        },
    })
})
import { complete, declared, type Completions } from './complete'
import { globals } from './commands'
import { getDefaultStore } from 'jotai'
import { functionsAtom } from '../state'

const at = (text: string, force = false): Completions | null => complete(text, text.length, force)
const names = (c: Completions | null) => c?.items.map(i => i.text) ?? []

beforeEach(() => {
    globals.clear()
    getDefaultStore().set(functionsAtom, {})
})

describe('函数编辑器补全', () => {
    test('行首：关键字与命令名；缩进不影响；空行不弹出，Ctrl+Space 才列出', () => {
        expect(names(at('    wh'))).toEqual(['while'])
        expect(names(at('li'))).toEqual([]) // life 是页面特定的命令：没有守卫就不提示
        expect(names(at('if 页面 == "play" {\n    li'))).toEqual(['life'])
        expect(names(at('fo'))).toEqual(['for'])
        expect(at('')).toBeNull()
        expect(names(at('', true))).toEqual(expect.arrayContaining(['if', 'let', 'say', 'pick']))
        expect(names(at('', true))).not.toContain('alloc')
        const c = at('say 1\n    wh')!
        expect([c.from, c.to]).toEqual([10, 12]) // 只替换已输入的词，缩进保留
        expect(at('# 注释里不补全 li')).toBeNull()
    })

    test('命令行：与控制台共用命令树，天赋/函数名等参数照常补全', () => {
        const play = 'if 页面 == "play" {\n    '
        expect(names(at(play + 'life a'))).toEqual(['attr'])
        expect(names(at(play + 'life attr '))).toEqual(expect.arrayContaining(['颜值', '智力', '体质', '家境', '快乐']))
        expect(names(at('pick add 魔法'))).toContain('魔法棒')
        const c = at('say 1\nfunction ', true)!
        expect(names(c)).toEqual(expect.arrayContaining(['list', 'edit', 'syntax']))
        // 替换区间指向光标所在的词
        const d = at(play + 'life at')!
        expect([d.from, d.to]).toEqual([play.length + 5, play.length + 7])
    })

    test('脚本调用函数：插值中的空格不影响后续参数补全和替换区间', () => {
        getDefaultStore().set(functionsAtom, { grow: 'param 年数\nparam 显示 = true' })
        const head = 'let n = 1\n    function grow 年数=${n + 1} '
        const c = at(head + 'xs')!
        expect(names(c)).toEqual(['显示='])
        expect([c.from, c.to]).toEqual([head.length, head.length + 2])
        expect(names(at(head + '显示='))).toEqual(['true', 'false'])
    })

    test('类型标注、带类型的默认表达式与调用处的数据补全', () => {
        expect(names(at('param 选择: ta'))).toEqual(['talent'])
        expect(names(at('param 开关:boolean = ch'))).toContain('chance(')
        getDefaultStore().set(functionsAtom, { pickOne: 'param 选择: talent' })
        expect(names(at('  function pickOne 选择=mfb'))).toContain('魔法棒')
    })

    test('表达式语境：变量（含脚本里声明的）、游戏状态、函数', () => {
        const text = 'param 年数 = 3\nlet 计数 = 0\nfor 名字 in ["a"] {\n    if 颜'
        expect(names(complete(text, text.length))).toEqual(['颜值'])
        const t2 = 'let 计数 = 0\nwhile 计'
        expect(names(complete(t2, t2.length))).toEqual(['计数'])
        expect(names(at('if ha')).slice(0, 3)).toEqual(['has_talent(', 'has_event(', 'has_achievement('])
        expect(names(at('let x = ra'))).toEqual(['rand('])
        expect(names(at('计数 += 年'))).toEqual(['年龄', '已活年数'])
        globals.set('累计', 1)
        expect(names(at('x = 累'))).toEqual(['累计'])
    })

    test('${…} 内是表达式；闭合之后回到命令；字符串内不补全', () => {
        expect(names(at('say ${年'))).toContain('年龄')
        expect(names(at('say ${颜值} 与 ${智'))).toEqual(['智力'])
        expect(at('say ${颜值} 后')).toBeNull() // 已闭合：say 的参数是任意文字，没有建议
        expect(at('if name == "颜')).toBeNull()
    })

    test('页面守卫决定页面特定命令的补全：pick add 在 pick 页补天赋、在 chara 页补名人', () => {
        const pick = 'if 页面 == "pick" {\n    pick add 爱'
        const chara = 'if 页面 == "chara" {\n    pick add 爱'
        expect(names(complete(pick, pick.length))).toContain('兼爱')
        expect(names(complete(pick, pick.length))).not.toContain('爱因斯坦')
        expect(names(complete(chara, chara.length))).toEqual(['爱因斯坦', '爱迪生'])
        // 没有守卫：按默认含义（天赋）
        expect(names(at('pick add 魔法'))).toContain('魔法棒')
        // else 分支与已闭合的块不提供页面信息
        expect(names(at('if 页面 == "alloc" {\n    say 1\n}\nal'))).toEqual([])
        expect(names(at('if 页面 == "alloc" {\n    say 1\n} else {\n    al'))).toEqual([])
        // || 取并集；嵌套取交集
        expect(names(at('if 页面 == "alloc" || 页面 == "play" {\n    li'))).toEqual([])
        expect(names(at('if 页面 == "play" || 页面 == "summary" {\n    li'))).toEqual(['life'])
        expect(names(at('if page == "alloc" {\n    al'))).toEqual(['alloc'])
    })

    test('关键字、运算符之后马上给出下一步（表达式的起点），写完操作数后不打扰', () => {
        expect(names(at('if '))).toEqual(expect.arrayContaining(['页面', 'age', 'rand(']))
        expect(names(at('while 年龄 < '))).toContain('颜值')
        expect(names(at('let n = '))).toContain('页面')
        expect(names(at('for i in '))).toContain('years')
        expect(names(at('say ${'))).toContain('page')
        expect(names(at('if max('))).toContain('年龄')
        expect(at('if 年龄 ')).toBeNull() // 刚写完操作数：该写运算符了
        expect(at('let n ')).toBeNull()
        expect(names(at('if 页面 == '))).toEqual(['"idle"', '"mode"', '"chara"', '"pick"', '"alloc"', '"play"', '"summary"', '"achv"', '"thanks"'])
    })

    test('块结尾：if 块里写 } 之后补 else if / else；else 块里不再给；else if 的条件照常补全', () => {
        const head = 'if 页面 == "pick" {\n    say 1\n'
        expect(names(at(head + '}'))).toEqual(['} else if', '} else {'])
        expect(names(at(head + '} el'))).toEqual(['} else if', '} else {'])
        expect(names(at(head + '} else '))).toEqual(['if', '{'])
        expect(names(at(head + '} else if '))).toEqual(expect.arrayContaining(['页面', 'age']))
        expect(names(at(head + '} else if 页面 == '))).toContain('"play"')
        const c = at(head + '}')!
        expect(c.from).toBe((head).length) // 替换整个 }
        // 循环块与 else 块的结尾不提示
        expect(at('for i in 1..3 {\n    say 1\n}')).toBeNull()
        expect(at(head + '} else {\n    say 2\n}')).toBeNull()
        // else if 里的守卫仍然生效
        expect(names(at(head + '} else if 页面 == "play" {\n    li'))).toEqual(['life'])
    })

    test('页面比较里的字符串补页面名', () => {
        expect(names(at('if 页面 == "al'))).toEqual(['alloc'])
        expect(names(at('if page == "p'))).toEqual(['pick', 'play'])
        expect(names(at('if 页面 == "', false)).length).toBe(9)
    })

    test('拼音：用拼音（全拼/首字母/混写）找中文名', () => {
        expect(names(at('if ym'))).toContain('页面')
        expect(names(at('if nl'))).toContain('年龄')
        expect(names(at('if yemian'))).toEqual(['页面'])
        expect(names(at('pick add mfb'))).toContain('魔法棒')
        expect(names(at('pick add mofab'))).toEqual(['魔法棒'])
        expect(names(at('say ${ysh'))).toEqual([]) // 没有叫 ysh… 的变量
        const t = 'let 计数 = 0\nwhile js'
        expect(names(complete(t, t.length))).toEqual(['计数']) // 脚本里声明的中文变量名也可用拼音
        expect(names(at('life a')).length).toBe(0) // 英文命令照旧
    })

    test('let/for/param 声明的名称可被扫描', () => {
        expect(declared('param a\nlet b = 1\nglobal c = 2\nfor d in 1..3 {\n}\nsay x')).toEqual(['a', 'b', 'c', 'd'])
    })
})
