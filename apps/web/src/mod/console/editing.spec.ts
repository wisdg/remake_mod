import { describe, test, expect } from 'vitest'
import { completionEdit, editKey } from './editing'

// | 表示光标，两个 | 表示选区
function press(input: string, key = 'Enter', shift = false) {
    const a = input.indexOf('|')
    const b = Math.max(a, input.lastIndexOf('|') - 1)
    const text = input.replaceAll('|', '')
    const edit = editKey(text, a, b, key, shift)
    if (!edit) return null
    const { from, to, insert, start, end } = edit
    const next = text.slice(0, from) + insert + text.slice(to)
    return next.slice(0, start) + '|' + (end === start ? '' : next.slice(start, end) + '|') + next.slice(end)
}

describe('结构编辑', () => {
    test('展开花括号，内层缩进两个空格，保留右侧代码', () => {
        expect(press('{|}')).toBe('{\n  |\n}')
        expect(press('  if true { | } else {')).toBe('  if true {\n    |\n  } else {')
        expect(press('  } else if false {|}')).toBe('  } else if false {\n    |\n  }')
        expect(press('  } else {|}')).toBe('  } else {\n    |\n  }')
        expect(press('repeat 3 {|say hello|}')).toBe('repeat 3 {\n  |\n}')
        expect(press('  for x in xs {|')).toBe('  for x in xs {\n    |')
        expect(press('  say ok|')).toBe('  say ok\n  |')
        expect(press('say ${|}')).toBe('say ${\n|}')
        expect(press('  # {|}')).toBe('  # {\n  |}')
    })

    test('Tab、Shift+Tab、退格和 } 共用缩进宽度', () => {
        expect(press('|', 'Tab')).toBe('  |')
        expect(press('    say| hi', 'Tab', true)).toBe('  say| hi')
        expect(press('    |', 'Backspace')).toBe('  |')
        expect(press('    |', '}')).toBe('  }|')
        expect(press('say |', 'Backspace')).toBeNull()
        expect(press('\t|', '}')).toBe('}|')
    })

    test('多行缩进与反缩进保留选区，末尾行首除外', () => {
        const input = 's|ay 1\n  say 2\n|say 3'
        const indented = press(input, 'Tab')!
        expect(indented).toBe('  s|ay 1\n    say 2\n|say 3')
        expect(press(indented, 'Tab', true)).toBe(input)
        expect(press('|  a\n b|', 'Tab', true)).toBe('|a\nb|')
        expect(press('|a\n | b', 'Tab', true)).toBe('|a\n|b')
        expect(press('|abc|', 'Tab')).toBe('  |abc|')
    })

    test('补全不会在已有空格前重复插入空格', () => {
        const item = { text: 'pick', continues: true }
        expect(completionEdit('pi add', 0, 2, item).insert).toBe('pick')
        expect(completionEdit('pi\n', 0, 2, item).insert).toBe('pick ')
    })
})
