import { BlockHead } from './script'

/** 所有位置都是 textarea 使用的 UTF-16 偏移。一次操作只替换一个区间，选区是替换后的绝对位置。 */
export interface TextEdit {
    from: number
    to: number
    insert: string
    start: number
    end: number
}

export const Indent = '  '
const lineStart = (text: string, pos: number) => pos === 0 ? 0 : text.lastIndexOf('\n', pos - 1) + 1
const leading = (s: string) => s.match(/^[ \t]*/)![0]
const outdent = (s: string) => s.startsWith(Indent) ? Indent.length : /^[ \t]/.test(s) ? 1 : 0

function replace(from: number, to: number, insert: string, start = from + insert.length, end = start): TextEdit {
    return { from, to, insert, start, end }
}

export function completionEdit(text: string, from: number, to: number, item: { text: string; continues?: boolean }) {
    const space = item.continues && !/[ \t]/.test(text.charAt(to))
    return replace(from, to, item.text + (space ? ' ' : ''))
}

/** 缩进整行，保留原选区；选区刚好结束在下一行行首时不改变那一行。 */
function indentLines(text: string, a: number, b: number, back: boolean) {
    const from = lineStart(text, a)
    const to = b > a && text[b - 1] === '\n' ? b - 1 : b
    const next = text.indexOf('\n', to)
    const end = next < 0 ? text.length : next
    const lines = text.slice(from, end).split('\n')
    const insert = lines.map(s => back ? s.slice(outdent(s)) : Indent + s).join('\n')
    const start = back ? Math.max(from, a - outdent(lines[0]!)) : a + Indent.length
    const delta = insert.length - (end - from)
    // 选区若止于被移除的行首空格中，端点应停在该行的开头。
    const lastStart = from + insert.lastIndexOf('\n') + 1
    return replace(from, end, insert, start, a === b ? start : Math.max(start, lastStart, b + delta))
}

/** 结构编辑。普通字符、系统快捷键和输入法组合由浏览器处理。 */
export function editKey(text: string, a: number, b: number, key: string, shift = false): TextEdit | null {
    if (key === 'Tab') return a === b && !shift ? replace(a, b, Indent) : indentLines(text, a, b, shift)
    if (key !== 'Enter' && key !== 'Backspace' && key !== '}') return null
    const from = lineStart(text, a)
    const before = text.slice(from, a)
    const indent = leading(before)
    if (key === 'Enter') {
        // 只识别块头和单独的花括号；注释、命令正文和 ${…} 里的 { 不增加缩进。
        const header = before.trim()
        const block = header === '{' || Object.values(BlockHead).some(pattern => pattern.test(header))
        if (!block) return replace(a, b, '\n' + indent)
        const inside = '\n' + indent + Indent
        const close = text.slice(b).match(/^[ \t]*(?=\})/)
        if (!close) return replace(a, b, inside)
        const open = from + before.trimEnd().length
        return replace(open, b + close[0].length, inside + '\n' + indent, open + inside.length)
    }
    if (before === indent && indent && a === b) {
        const step = indent.endsWith(Indent) ? Indent.length : 1
        if (key === 'Backspace') return replace(a - step, b, '')
        if (key === '}') return replace(a - step, b, '}')
    }
    return null
}
