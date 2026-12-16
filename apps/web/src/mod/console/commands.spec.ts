import { test, expect, describe, beforeEach, vi } from 'vitest'

// 测试环境没有浏览器：补一个内存版 localStorage（存档模块与 atomWithStorage 在加载时就会用到）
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
import { getDefaultStore } from 'jotai'
import { RESET } from 'jotai/utils'
import * as hooks from '@remake/hooks'
import { Step } from '@remake/hooks'
import { events, characters } from '@remake/data'
import { execute, dispatcher, checkScript, type Source, type Printable } from './commands'
import { functionsAtom } from '../state'

const store = getDefaultStore()
const text = (c: Printable) => (typeof c === 'string' ? c : c.map(s => s.text).join(''))

let out: { kind: string; text: string }[]
const src: Source = {
    print: (c, kind = 'out') => void out.push({ kind, text: text(c) }),
    clear: () => void (out.length = 0),
    edit: () => {},
}
const run = (...lines: string[]) => lines.forEach(l => execute(l, src))
const said = () => out.map(o => o.text)
const errors = () => out.filter(o => o.kind === 'err').map(o => o.text)

const reset = () => {
    out = []
    store.set(functionsAtom, {})
    store.set(hooks.profileAtom, { times: 0, talents: new Set<number>(), events: new Set<number>(), achievements: new Set<number>() })
    store.set(hooks.configAtom, { points: 20, allocate: 10, spirit: 5 } as hooks.Config)
    store.set(hooks.modeAtom, hooks.Mode.Classic)
    store.set(hooks.gameStateAtom, null)
    store.set(hooks.logsAtom, [])
    store.set(hooks.destinyAtom, new Map())
    store.set(hooks.fateHistoryAtom, [])
    store.set(hooks.chronicleAtom, [])
    store.set(hooks.pickedAtom, new Set())
    store.set(hooks.replacedAtom, null)
    store.set(hooks.allocAtom, { charm: 0, intelligence: 0, strength: 0, money: 0 })
    store.set(hooks.baseAllocAtom, { charm: 0, intelligence: 0, strength: 0, money: 0 })
    store.set(hooks.charaPickedAtom, null)
    store.set(hooks.stepAtom, Step.Pick)
}
beforeEach(reset)

const defineFn = (name: string, body: string) => store.set(functionsAtom, { ...store.get(functionsAtom), [name]: body })

describe('函数', () => {
    test('执行：注释与空行不执行；每条命令回显；list 显示参数与说明', () => {
        defineFn('hello', '# 打招呼\nparam 名字 = "世界"\n\nsay 你好 ${名字}\nsay 再见')
        run('function hello')
        expect(errors()).toEqual([])
        expect(said().filter(t => t.includes('▸'))).toEqual(['  ▸ say 你好 世界', '  ▸ say 再见'])
        out = []
        run('function hello 名字=小明', 'function list')
        expect(said()).toContain('你好 小明')
        expect(said().at(-1)).toBe('hello  5 行 · 参数 名字? · 打招呼')
    })

    test('参数检查：缺少必填、未知参数', () => {
        defineFn('f', 'param n\nsay ${n}')
        run('function f')
        expect(errors()[0]).toBe('函数 f 第 1 行：缺少参数 n（调用时写 n=值）')
        out = []
        run('function f n=1 x=2')
        expect(errors()[0]).toBe('函数 f：没有参数 x（可用：n）')
        out = []
        run('function f n=3')
        expect(said()).toContain('3')
    })

    test('按函数签名补全：必填优先，显示默认表达式，只列尚未填写的顶层参数', () => {
        defineFn('成长', 'param 年数 = rand(1, 5)\nparam 名字\nparam 称呼 = "小 明"\nif true {\n    param 内部\n}')
        const head = 'function 成长 '
        const suggestions = dispatcher.suggestions(head, src)
        expect(suggestions.map(s => [s.text, s.tooltip])).toEqual([
            ['名字=', '必填'],
            ['年数=', '可选 · 默认 rand(1, 5)'],
            ['称呼=', '可选 · 默认 "小 明"'],
        ])
        const prefix = head + '名字="小 \\"明\\""   '
        const input = prefix + 'ns'
        expect(dispatcher.suggestions(input, src)).toEqual([
            expect.objectContaining({ text: '年数=', start: prefix.length, end: input.length, continues: false }),
        ])
        expect(dispatcher.problem(dispatcher.parse(input, src))).not.toBeNull() // Enter 可采纳半个参数名
        expect(dispatcher.suggestions(head + '名字="小 ns', src)).toEqual([])
        expect(dispatcher.problem(dispatcher.parse(head + '名字="小', src))?.message).toContain('引号未闭合')
        expect(dispatcher.suggestions(head + "名字='小 明' 年数=3 ", src).map(s => s.text)).toEqual(['称呼='])
        expect(dispatcher.suggestions(prefix + '年数=3 称呼=你好 ', src)).toEqual([])
    })

    test('布尔默认值提示 true/false，只替换等号后的值，不限制实际传参类型', () => {
        defineFn('f', 'param 开关 = false\nparam 名字 = "true"\nsay ${开关}')
        const head = 'function "f" 名字=小明 开关='
        expect(dispatcher.suggestions(head, src).map(s => s.text)).toEqual(['true', 'false'])
        expect(dispatcher.suggestions(head + 'f', src)).toEqual([
            expect.objectContaining({ text: 'false', start: head.length, end: head.length + 1 }),
        ])
        expect(dispatcher.suggestions(head + 'true', src)).toEqual([])
        expect(dispatcher.suggestions('function f 名字=', src)).toEqual([])
        run(head + '"仍是 字符串"')
        expect(said()).toContain('仍是 字符串')
    })

    test('按最新保存的函数补全；无参数、脚本错误、管理子命令不提示参数', () => {
        defineFn('f', 'param x')
        expect(dispatcher.suggestions('function f ', src).map(s => s.text)).toEqual(['x='])
        expect(dispatcher.suggestions('function show f ', src)).toEqual([])
        defineFn('f', 'param y = 1')
        expect(dispatcher.suggestions('function f ', src).map(s => s.text)).toEqual(['y='])
        defineFn('f', 'say hello')
        expect(dispatcher.suggestions('function f ', src)).toEqual([])
        defineFn('f', 'param x\nif true {')
        expect(dispatcher.suggestions('function f ', src)).toEqual([])
    })

    test('游戏类型共用命令的数据解析、拼音候选与稀有度，传入脚本的是 id', () => {
        defineFn('gift', 'param 天赋: talent\nparam 成就: achievement\nparam 事件: event\nparam 名人: chara = "unique"\npick add ${天赋}\nsay ${成就} ${事件} ${名人}')
        const head = 'function   gift  天赋='
        const items = dispatcher.suggestions(head + 'mfb', src)
        expect(items[0]).toMatchObject({ text: '魔法棒', start: head.length, grade: expect.any(Number) })
        expect(items[0]?.tooltip).toContain('#')
        expect(dispatcher.suggestions('function gift 成就="经 典', src).map(s => s.text)).toContain('"经 典 老 歌"')
        expect(dispatcher.suggestions('function gift 事件=你出生了，是个男', src).map(s => s.text)).toContain('10001')
        expect(dispatcher.suggestions('function gift 名人=爱因', src).map(s => s.text)).toContain('爱因斯坦')
        run(head + '魔法棒 成就="经 典 老 歌" 事件=10001')
        expect(errors()).toEqual([])
        expect(said()).toContain('263 10001 unique')
        expect([...store.get(hooks.pickedAtom)]).toHaveLength(1)
    })

    test('调用前检查与编辑器诊断：缺参、类型、空值、重复，拒绝有问题的调用且不产生部分效果', () => {
        defineFn('f', 'say 不应执行\nparam 开关: boolean\nparam 文本: string = "默认"')
        const problem = (s: string) => dispatcher.problem(dispatcher.parse(s, src))?.message
        expect(problem('function f ')).toContain('缺少参数 开关')
        expect(problem('function f 开关=')).toContain('请填写参数')
        expect(problem('function f 开关=1')).toContain('true 或 false')
        expect(problem('function f 开关=true 文本=123')).toContain('字符串')
        expect(problem('function f 开关=true 开关=false')).toContain('重复')
        expect(problem('function f 开关=false 文本="" ')).toBeUndefined()
        expect(dispatcher.suggestions('function f 开关=', src).map(s => s.text)).toEqual(['true', 'false'])
        expect(checkScript('say hi\nfunction f 开关=maybe')).toEqual([{ line: 2, level: 'error', message: problem('function f 开关=maybe') }])
        expect(checkScript('function f 开关=${chance(0.5)}')).toEqual([])
        run('function f', 'function f 开关=0')
        expect(said()).not.toContain('不应执行')
        expect(errors()).toHaveLength(2)
    })

    test('函数参数的高亮以完整键值对为单位，保留空白', () => {
        defineFn('f', 'param x\nparam y')
        const input = 'function f x="a b"   y=0 '
        const { segs } = dispatcher.highlight(input, src)
        expect(segs.map(s => s.text).join('')).toBe(input)
        expect(segs.filter(s => s.kind.startsWith('arg')).map(s => s.text)).toEqual(['f', 'x="a b"', 'y=0'])
    })

    test('控制流与游戏状态：开局、读取属性、循环推进', () => {
        defineFn(
            'grow',
            [
                'pick add 魔法棒',
                'goto alloc',
                'alloc random',
                'alloc start',
                'let 循环 = 0',
                'while 已活年数 < 6 && 生命 > 0 {',
                '    life next',
                '    循环 += 1',
                '}',
                'say 活了 ${已活年数} 年，循环 ${循环} 次',
            ].join('\n'),
        )
        run('function grow')
        expect(errors()).toEqual([])
        const years = store.get(hooks.logsAtom).length
        expect(years).toBeGreaterThanOrEqual(1)
        expect(said().at(-1)).toBe(`活了 ${years} 年，循环 ${years} 次`)
    })

    test('has_talent 等函数按名称查询；for 遍历列表', () => {
        defineFn('check', ['pick add 魔法棒', 'goto alloc', 'alloc random', 'alloc start', 'for t in ["魔法棒", "生而为男"] {', '    say ${t}: ${has_talent(t)}', '}'].join('\n'))
        run('function check')
        expect(errors()).toEqual([])
        expect(said().filter(t => t.includes(': ') && !t.includes('▸'))).toEqual(['魔法棒: true', '生而为男: false'])
    })

    test('出错的一行中止整个调用，并指出函数名与行号；脚本语法错误同样', () => {
        defineFn('bad', 'say 开始\nnonsense\nsay 不会执行')
        run('function bad')
        expect(said()).toContain('开始')
        expect(said()).not.toContain('不会执行')
        expect(errors().at(-1)).toBe('↳ 函数 bad 第 2 行出错，已中止')
        out = []
        defineFn('syn', 'say a\nif 1 +  {\n}')
        run('function syn')
        expect(errors()).toHaveLength(1)
        expect(errors()[0]).toMatch(/^函数 syn 第 2 行：表达式不完整/)
        expect(said()).not.toContain('a')
        out = []
        defineFn('rt', 'say ${1 / 0}')
        run('function rt')
        expect(errors()[0]).toBe('函数 rt 第 1 行：除以 0')
    })

    test('函数可调用函数并传参；递归有层数上限，不会卡死', () => {
        defineFn('outer', 'say a\nfunction inner n=${1 + 1}\nsay c')
        defineFn('inner', 'param n\nsay b${n}')
        run('function outer')
        expect(said().filter(t => /^[abc]\d?$/.test(t))).toEqual(['a', 'b2', 'c'])
        out = []
        defineFn('loop', 'function loop')
        run('function loop')
        expect(errors().join('\n')).toContain('函数调用超过')
        out = []
        run('function outer') // 中止后调用栈复原
        expect(errors()).toEqual([])
    })

    test('死循环被步数与命令数上限拦下', () => {
        defineFn('spin', 'while true {\n}')
        run('function spin')
        expect(errors()[0]).toContain('死循环')
        out = []
        defineFn('flood', 'while true {\n    say x\n}')
        run('function flood')
        expect(errors().join()).toContain('一次调用最多执行 10000 条命令')
    })

    test('全局变量：global 声明，var / eval 查看与修改', () => {
        defineFn('count', 'global 计数 = 计数 + 1')
        run('var set 计数 0', 'function count', 'function count', 'eval 计数', 'eval [1, "a"] + [2 * 3]', 'eval 颜值')
        expect(errors().length).toBe(1) // 没有人生时读取颜值失败
        expect(said().filter(t => t === '2' || t === '[1, "a", 6]').length).toBe(2)
        defineFn('计时', 'say 1')
        expect(dispatcher.suggestions('var delete j', src).map(s => s.text)).toEqual(['计数'])
        out = []
        run('var', 'var delete 计数', 'var')
        expect(said()).toEqual(['计数 = 2', '已删除 计数', '没有全局变量：脚本里 global 名称 = … 声明，或 var set <名称> <表达式>'])
    })

    test('名称限制、删除、补全、没有 function set', () => {
        run('function edit list')
        expect(errors()[0]).toContain('函数名只能含')
        out = []
        defineFn('a', 'say 1')
        run('function delete a', 'function a')
        expect(store.get(functionsAtom)).toEqual({})
        expect(errors()[0]).toContain('未知函数')
        out = []
        run('function set x say 1')
        expect(errors()[0]).toContain('未知函数')
        defineFn('开局', 'say 1')
        const s = dispatcher.suggestions('function ', src).map(x => x.text)
        expect(s).toEqual(expect.arrayContaining(['list', 'show', 'edit', 'delete', 'syntax', '开局']))
        expect(s).not.toContain('set')
    })

    test('function edit 打开编辑器窗口；checkScript 检查语法与未知命令', () => {
        const opened: string[] = []
        const withEdit: Source = { ...src, edit: n => void opened.push(n) }
        execute('function edit demo', withEdit)
        expect(opened).toEqual(['demo'])
        expect(checkScript('say 1\nsay 2')).toEqual([])
        expect(checkScript('say 1\nfoo bar')).toEqual([{ line: 2, message: '未知命令 foo', level: 'warn' }])
        expect(checkScript('say 1\nlife next')).toEqual([
            { line: 2, message: 'life 只在 play/summary 页面可用：请写在 if 页面 == "play" { … } 里', level: 'error' },
        ])
        expect(checkScript('if 页面 == "play" {\n    life next\n}')).toEqual([])
        expect(checkScript('if page == "alloc" {\n    life next\n}')).toEqual([
            { line: 2, message: 'life 只在 play/summary 页面可用；此处页面只可能是 alloc', level: 'error' },
        ])
        // else 分支不提供页面信息；名人页的 pick add 需要守卫，天赋版不需要
        expect(checkScript('if 页面 == "play" {\n    say 1\n} else {\n    alloc random\n}')[0]?.level).toBe('error')
        expect(checkScript('pick add 魔法棒')).toEqual([])
        expect(checkScript('pick add 爱因斯坦')[0]?.message).toContain('pick add <名人> 只在 chara 页面可用')
        expect(checkScript('if 页面 == "chara" {\n    pick add 爱因斯坦\n}')).toEqual([])
        expect(checkScript('if true {\n  say 1')).toEqual([{ line: 2, message: '缺少 }：有块没有结束', level: 'error' }])
    })
})

describe('名人模式：复用 pick', () => {
    const toChara = () => {
        store.set(hooks.modeAtom, hooks.Mode.Celebrity)
        store.set(hooks.configAtom, {
            points: 20,
            allocate: 10,
            spirit: 5,
            chara: { count: 3, knife: 10 },
            unique: { limit: 10, config: { prop: [[5, 1]], talent: [[2, 1]] } },
        } as unknown as hooks.Config)
        store.set(hooks.charaPulledAtom, RESET)
        store.set(hooks.charaPickedAtom, null)
        store.set(hooks.uniqueAtom, null)
        run('goto chara')
    }

    test('pick 列出候选；pick add 选择；goto alloc 以所选角色开始', () => {
        toChara()
        out = []
        run('pick')
        const pulled = store.get(hooks.charaPulledAtom)
        expect(pulled.characters).toHaveLength(3)
        expect(said().filter(t => t.startsWith('· '))).toHaveLength(3)
        const name = characters.get(pulled.characters[0]!)!.name
        run(`pick add ${name}`)
        expect(errors()).toEqual([])
        expect(store.get(hooks.charaPickedAtom)).toEqual({ type: 'character', id: pulled.characters[0] })
        out = []
        run('pick')
        expect(said().filter(t => t.startsWith('✔ '))).toHaveLength(1)
        run('goto alloc')
        expect(errors()).toEqual([])
        expect(store.get(hooks.stepAtom)).toBe(Step.Alloc)
        expect([...store.get(hooks.pickedAtom)]).toEqual(characters.get(pulled.characters[0]!)!.talent)
        out = []
        run('alloc')
        expect(said()[0]).toContain('名人模式')
    })

    test('没选角色不能进入；pick refresh 重抽；唯一角色需先生成', () => {
        toChara()
        run('goto alloc')
        expect(errors()[0]).toContain('请先选择角色')
        out = []
        const before = store.get(hooks.charaPulledAtom)
        run('pick refresh')
        expect(store.get(hooks.charaPulledAtom)).not.toBe(before)
        out = []
        run('pick add 独一无二的我', 'goto alloc')
        expect(errors()[0]).toContain('请先生成唯一角色')
        out = []
        run('unique generate', 'goto alloc')
        expect(errors()).toEqual([])
        expect(store.get(hooks.stepAtom)).toBe(Step.Alloc)
    })

    test('天赋选择页的 pick add 不受影响；名人页不接受天赋', () => {
        run('pick add 魔法棒')
        expect([...store.get(hooks.pickedAtom)]).toHaveLength(1)
        toChara()
        out = []
        run('pick add 魔法棒')
        expect(errors()[0]).toContain('未知名人')
    })
})

describe('js 已移除', () => {
    test('不再有 js 命令', () => {
        run('js 1+1')
        expect(errors()[0]).toContain('未知命令')
    })
})

describe('属性分配', () => {
    const toAlloc = () => run('pick add 魔法棒 生而为男 乡间微风', 'goto alloc')

    test('从别的页面进入分配页：此前残留的点数分配作废', () => {
        store.set(hooks.allocAtom, { charm: 5, intelligence: 5, strength: 5, money: 5 })
        toAlloc()
        expect(store.get(hooks.allocAtom)).toEqual({ charm: 0, intelligence: 0, strength: 0, money: 0 })
        expect(store.get(hooks.leftPointsAtom).left).toBe(store.get(hooks.leftPointsAtom).total)
    })

    test('只在分配页可用：在别的页面上说明它适用的页面', () => {
        run('alloc')
        expect(errors()[0]).toBe('alloc 只在 alloc 页面可用（当前页面 pick）')
        out = []
        run('alloc set 颜值 3')
        expect(errors()[0]).toBe('alloc 只在 alloc 页面可用（当前页面 pick）')
    })

    test('分配、夹取、随机、清空、开始', () => {
        toAlloc()
        expect(errors()).toEqual([])
        out = []
        run('alloc set 颜值 6', 'alloc set 智力 99')
        const left = store.get(hooks.leftPointsAtom)
        expect(store.get(hooks.allocAtom)).toMatchObject({ charm: 6, intelligence: 10 })
        expect(left.left).toBe(left.total - 16)
        expect(said().some(t => t.includes('智力 夹到 10'))).toBe(true)
        run('alloc start')
        expect(errors().at(-1)).toContain('未分配')
        run('alloc random')
        expect(store.get(hooks.leftPointsAtom).left).toBe(0)
        run('alloc clear')
        expect(store.get(hooks.leftPointsAtom).alloced).toBe(0)
        run('alloc random', 'alloc start')
        expect(store.get(hooks.stepAtom)).toBe(Step.Play)
        expect(store.get(hooks.gameStateAtom)).not.toBeNull()
    })

    test('作弊：alloc force 不受上限与点数限制，可超支开局', () => {
        toAlloc()
        run('alloc force set 颜值 99', 'alloc force add 智力 50')
        expect(errors()).toEqual([])
        expect(store.get(hooks.allocAtom)).toMatchObject({ charm: 99, intelligence: 50 })
        expect(store.get(hooks.leftPointsAtom).left).toBeLessThan(0)
        expect(said().some(t => t.includes('alloc force start'))).toBe(true)
        run('alloc start')
        expect(errors().at(-1)).toContain('超支')
        expect(store.get(hooks.stepAtom)).toBe(Step.Alloc)
        run('alloc force start')
        expect(store.get(hooks.stepAtom)).toBe(Step.Play)
        expect(store.get(hooks.gameStateAtom)!.props.current).toMatchObject({ charm: 99, intelligence: 50 })
    })

    test('函数里一气呵成：选天赋→分配→开局→推进', () => {
        store.set(functionsAtom, { quick: 'pick add 魔法棒 生而为男 乡间微风\ngoto alloc\nalloc random\ngoto play\nlife next 3' })
        out = []
        run('function quick')
        expect(errors()).toEqual([])
        expect(store.get(hooks.logsAtom).length).toBeGreaterThanOrEqual(1)
    })
})

describe('destiny：过去与未来', () => {
    /** 开一局并活满 years 年（随机开局可能夭折，重来直到活满） */
    const start = (years: number) => {
        for (let tries = 0; tries < 50; tries++) {
            reset()
            run('pick add 魔法棒', 'goto alloc', 'alloc random', 'alloc start')
            if (years) run(`life next ${years}`)
            expect(errors()).toEqual([])
            if (store.get(hooks.logsAtom).length === years && store.get(hooks.gameStateAtom)!.life > 0) return
        }
        throw new Error('无法活满')
    }
    const eventName = (id: number) => events.get(id)!.event

    test('在分配页改写盲盒，保留分配页面和未开始状态', () => {
        run('pick add 1145', 'destiny replace 1145 1138', 'goto alloc', 'destiny replace 1145 1133')
        expect(errors()).toEqual([])
        expect(store.get(hooks.stepAtom)).toBe(Step.Alloc)
        expect(store.get(hooks.gameStateAtom)).toBeNull()
        expect(store.get(hooks.replacedAtom)?.talents.talents.has(1133)).toBe(true)
        expect(store.get(hooks.destinyAtom).size).toBe(0)
    })

    test('event why 检查下一年的自然概率，不消耗指定或推进时间线', () => {
        start(0)
        run('destiny force next 11451')
        const pins = store.get(hooks.destinyAtom)
        const state = store.get(hooks.gameStateAtom)
        run('event why 11451')
        expect(errors()).toEqual([])
        expect(said()).toContain('未加入该年龄池')
        expect(said()).toContain('主事件 0.00% · 分支带入 0.00%')
        expect(store.get(hooks.destinyAtom)).toBe(pins)
        expect(store.get(hooks.gameStateAtom)).toBe(state)
    })

    test('插入即时事件不计年，回退保留目标年开始前的插入记录', () => {
        start(0)
        run('life event 10069', 'destiny force next 10002', 'life next', 'life event 11451', 'eval years')
        expect(said().at(-1)).toBe('1')
        expect(store.get(hooks.logsAtom)).toHaveLength(3)
        run('destiny force next 10001', 'life next', 'destiny force event 1 10002')
        expect(store.get(hooks.logsAtom)).toHaveLength(4)
        run('life rewind', 'eval years')
        expect(said().at(-1)).toBe('1')
        expect(store.get(hooks.logsAtom)).toHaveLength(3)
        expect(store.get(hooks.gameStateAtom)!.events.has(11451)).toBe(true)
        run('life rewind')
        expect(store.get(hooks.logsAtom)).toHaveLength(1)
        expect(store.get(hooks.gameStateAtom)!.events.has(11451)).toBe(false)
        expect(errors()).toEqual([])
    })

    test('改写中途遇到无效年龄时原局不变', () => {
        start(0)
        run('destiny force next 10001', 'life next', 'destiny force next 10002', 'life next')
        const timeline = () => [store.get(hooks.logsAtom), store.get(hooks.chronicleAtom), store.get(hooks.gameStateAtom),
            store.get(hooks.fateHistoryAtom), store.get(hooks.destinyAtom)]
        const old = timeline()
        run('destiny force event 0 11468')
        expect(errors()).toHaveLength(1)
        timeline().forEach((value, i) => expect(value).toBe(old[i]))
    })

    test('普通指定实际未命中时报告原因，改写不覆盖原局', () => {
        start(0)
        run('life talent add 2036', 'destiny next 10001', 'life next')
        expect(said().some(x => x.includes('指定未命中'))).toBe(true)
        const before = store.get(hooks.logsAtom)
        out = []
        run('destiny event 0 10001')
        expect(said().some(x => x.includes('已保留原局'))).toBe(true)
        expect(said().some(x => x.includes('已改写过去'))).toBe(false)
        expect(store.get(hooks.logsAtom)).toBe(before)
        expect(store.get(hooks.destinyAtom).size).toBe(0)
    })

    test('未来：指定下一年，届时生效并清除', () => {
        start(2)
        run('destiny next 你出生了，是个女孩。')
        expect(store.get(hooks.destinyAtom).size).toBe(1)
        run('life next')
        expect(store.get(hooks.destinyAtom).size).toBe(0)
    })

    test('强行指定：无视条件，让不可能的事件发生', () => {
        start(1)
        const age = store.get(hooks.gameStateAtom)!.props.current.age + 1
        run('destiny force next 你出生了，是个女孩。', 'life next')
        const log = store.get(hooks.logsAtom).at(-1)!
        expect(log.age).toBe(age)
        expect(log.events[0]).toBe(10002)
    })

    test('过去：改写已发生的事件，回到那一年重新经历并走回原来的年数', () => {
        start(5)
        const before = store.get(hooks.logsAtom)
        out = []
        run('destiny force event 2 你出生了，是个女孩。')
        expect(errors()).toEqual([])
        const logs = store.get(hooks.logsAtom)
        expect(logs).toHaveLength(Math.min(5, logs.length))
        expect(logs[2]!.events[0]).toBe(10002)
        expect(logs[1]).toBe(before[1])
        expect(said().some(t => t.startsWith('已改写过去'))).toBe(true)
        expect(store.get(hooks.destinyAtom).size).toBe(0)
        expect(eventName(10002)).toBeTruthy()
    })

    test('与已发生的相同则无需改写，只是搁置', () => {
        start(3)
        const happened = store.get(hooks.logsAtom)[1]!.events[0]!
        const logs = store.get(hooks.logsAtom)
        run(`destiny force event 1 ${happened}`)
        expect(store.get(hooks.logsAtom)).toBe(logs)
    })

    test('时光倒流后同一年龄的两次经历可分别指定（回归：命运之树指定事件无效）', () => {
        for (let tries = 0; tries < 50; tries++) {
            start(5) // 0~4 岁；下一年 5 岁
            run('destiny force next 11468') // 5 岁：时光倒流 5 年 → 回到 0 岁
            run('destiny force event 5 10002 nth 2') // 第二次走到 5 岁
            expect(errors()).toEqual([])
            expect([...store.get(hooks.destinyAtom).keys()].sort()).toEqual(['event:5:0', 'event:5:1'])
            run('life next 6')
            const logs = store.get(hooks.logsAtom)
            if (logs.length < 11) continue // 中途夭折，重来
            expect(logs[5]!.events[0]).toBe(11468)
            expect(store.get(hooks.gameStateAtom)!.visits.get(5)).toBe(2)
            expect(logs[10]!.age).toBe(5)
            expect(logs[10]!.events[0]).toBe(10002)
            expect(store.get(hooks.destinyAtom).size).toBe(0)
            return
        }
        throw new Error('无法活满')
    })

    test('life rewind：回到几年前，抹去之后的经历', () => {
        start(4)
        run('life rewind 2')
        expect(errors()).toEqual([])
        expect(store.get(hooks.logsAtom)).toHaveLength(2)
        expect(store.get(hooks.gameStateAtom)!.props.current.age).toBe(1)
        run('life rewind 9')
        expect(errors().at(-1)).toContain('不能回到')
    })
})

describe('示例：把五项属性设为同一个值', () => {
    test('for 遍历属性名 + life attr set', () => {
        store.set(functionsAtom, {
            满属性: '# 把五项属性设为同一个值\nparam 值 = 10\nfor 属性 in ["颜值", "智力", "体质", "家境", "快乐"] {\n    life attr ${属性} set ${值}\n}',
        })
        run('pick add 魔法棒', 'goto alloc', 'alloc random', 'alloc start')
        run('function 满属性 值=15')
        expect(errors()).toEqual([])
        expect(store.get(hooks.gameStateAtom)!.props.current).toMatchObject({ charm: 15, intelligence: 15, strength: 15, money: 15, spirit: 15 })
    })
})

describe('示例：按页面分支的“修仙基础礼包”', () => {
    const gift = [
        '# 修仙基础礼包：按当前页面做该做的事',
        'if 页面 == "pick" {',
        '    pick add 悟道 灵光 转世重修',
        '} else if 页面 == "alloc" {',
        '    alloc set 智力 10',
        '    alloc set 体质 10',
        '} else if 页面 == "play" {',
        '    life talent add 悟道',
        '    life attr 智力 add 20',
        '    life attr 体质 add 20',
        '    life event 10335',
        '} else {',
        '    say 当前页面（${页面}）没有可做的事',
        '}',
    ].join('\n')

    test('同一个函数在选天赋、分配、人生中各做各的；页面守卫齐全，没有诊断', () => {
        expect(checkScript(gift)).toEqual([])
        store.set(functionsAtom, { 修仙礼包: gift })
        run('function 修仙礼包')
        expect([...store.get(hooks.pickedAtom)].sort()).toEqual([1074, 1081, 1134])
        run('goto alloc', 'function 修仙礼包')
        expect(store.get(hooks.allocAtom)).toMatchObject({ intelligence: 10, strength: 10 })
        run('alloc random', 'alloc start')
        const before = store.get(hooks.gameStateAtom)!.props.current
        run('function 修仙礼包')
        expect(errors()).toEqual([])
        const now = store.get(hooks.gameStateAtom)!
        expect(now.talents.has(1074)).toBe(true)
        expect(now.events.has(10335)).toBe(true)
        expect(now.props.current.intelligence).toBeGreaterThanOrEqual(before.intelligence + 20)
        out = []
        run('goto idle', 'function 修仙礼包')
        expect(said().at(-1)).toBe('当前页面（idle）没有可做的事')
    })
})

describe('拼音搜索', () => {
    const sug = (input: string) => dispatcher.suggestions(input, src).map(s => s.text)

    test('天赋、成就、枚举、函数名都能用拼音补全；命中前缀的排在子串前', () => {
        expect(sug('talent info mfb')).toContain('魔法棒')
        expect(sug('pick add mofab')[0]).toBe('魔法棒')
        expect(sug('goto fp')).toEqual(['alloc']) // 分配 = fen pei（别名）
        expect(sug('life attr yl').length).toBe(0) // 没有人生：life 不可用
        defineFn('开局礼包', 'say 1')
        expect(sug('function kj')).toEqual(['开局礼包'])
    })

    test('搜索命令的关键词也可用拼音', () => {
        run('talent search mfb')
        expect(said().some(t => t.startsWith('魔法棒'))).toBe(true)
    })
})
