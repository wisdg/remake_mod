import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useAtom, useSetAtom } from 'jotai'
import Window, { type Geometry } from '../window/Window'
import { editorsAtom, functionsAtom } from '../state'
import { checkScript } from './commands'
import { complete, type Completions } from './complete'
import { isValidName } from './functions'
import './FunctionEditor.css'

const Indent = '    '
let canvas: HTMLCanvasElement | null = null
const defaults = (name: string) => (): Geometry => {
    // 多个编辑器错开摆放
    const shift = ([...name].reduce((a, c) => a + c.charCodeAt(0), 0) % 6) * 28
    const w = Math.min(640, window.innerWidth - 32)
    const h = Math.min(480, window.innerHeight - 96)
    return { x: Math.max(16, Math.round((window.innerWidth - w) / 2) - 120 + shift), y: 48 + shift, w, h, mode: 'normal' }
}

/**
 * 函数编辑器：独立窗口。行号栏标出有问题的行，下方列出语法错误与可疑的命令；
 * Ctrl+S 保存，Enter 沿用缩进（遇 { 多缩进一级），Tab 插入缩进；输入时自动补全（↑↓ 选择，Tab / Enter 采纳，Esc 关闭，Ctrl+空格 主动唤出）。
 */
export function FunctionEditor({ name }: { name: string }) {
    const [functions, setFunctions] = useAtom(functionsAtom)
    const setEditors = useSetAtom(editorsAtom)
    const saved = functions[name]
    const [text, setText] = useState(saved ?? '')
    const [at, setAt] = useState({ line: 1, col: 1 })
    const area = useRef<HTMLTextAreaElement>(null)
    const gutter = useRef<HTMLPreElement>(null)
    // 补全：popup 为当前候选；navigated 表示用户用 ↑↓ 选过（此时 Enter 采纳，否则 Enter 照常换行）
    const [popup, setPopup] = useState<(Completions & { sel: number; x: number; y: number; flip: boolean }) | null>(null)
    const [navigated, setNavigated] = useState(false)
    const listRef = useRef<HTMLUListElement>(null)
    const lastPointer = useRef<{ x: number; y: number } | null>(null)
    // 选中项始终滚入可见范围（↑↓ 越过可视区时列表随之滚动）
    useLayoutEffect(() => {
        if (popup) listRef.current?.children[popup.sel]?.scrollIntoView({ block: 'nearest' })
    }, [popup?.sel, popup?.items]) // eslint-disable-line react-hooks/exhaustive-deps

    const dirty = text !== (saved ?? '')
    const diagnostics = useMemo(() => checkScript(text), [text])
    const marks = useMemo(() => new Map(diagnostics.map(d => [d.line, d.level])), [diagnostics])
    const lines = text.split('\n').length
    const valid = isValidName(name)
    const errors = diagnostics.filter(d => d.level === 'error').length

    const save = () => {
        if (!valid) return
        setFunctions({ ...functions, [name]: text.replace(/\s+$/, '') })
        setText(t => t.replace(/\s+$/, ''))
    }
    const close = () => {
        if (dirty && !window.confirm(`函数 ${name} 有未保存的修改，仍要关闭？`)) return
        setEditors(names => names.filter(n => n !== name))
    }
    // 程序改动文本（缩进、自动缩进、采纳补全）也走浏览器原生的“插入文本”，进入撤销栈：
    // 直接给受控的 textarea 赋值会清空撤销历史，Ctrl+Z 就会错乱。原生编辑会触发 input 事件，由 onChange 同步状态。
    const cursor = useRef<number | null>(null)
    useLayoutEffect(() => {
        if (cursor.current === null) return
        area.current?.setSelectionRange(cursor.current, cursor.current)
        cursor.current = null
    }, [text])
    const replace = (from: number, to: number, insert: string) => {
        const el = area.current!
        el.focus()
        el.setSelectionRange(from, to)
        if (document.execCommand('insertText', false, insert)) return
        // 不支持原生插入时的退路（无撤销）
        cursor.current = from + insert.length
        setText(text.slice(0, from) + insert + text.slice(to))
    }

    /** 在 value/cursor 处计算补全并定位弹窗（光标所在位置的下方，放不下则翻到上方） */
    const suggest = (value: string, cursor: number, force = false) => {
        const c = complete(value, cursor, force)
        const el = area.current
        if (!c || !el) return setPopup(null)
        const style = getComputedStyle(el)
        const lineHeight = parseFloat(style.lineHeight)
        const lineStart = value.lastIndexOf('\n', c.from - 1) + 1
        const row = value.slice(0, c.from).split('\n').length - 1
        canvas ??= document.createElement('canvas')
        const g = canvas.getContext('2d')!
        g.font = style.font
        const x = (gutter.current?.offsetWidth ?? 0) + parseFloat(style.paddingLeft) + g.measureText(value.slice(lineStart, c.from)).width - el.scrollLeft
        const y = parseFloat(style.paddingTop) + (row + 1) * lineHeight - el.scrollTop
        setNavigated(false)
        setPopup({ ...c, sel: 0, x, y, flip: y > el.clientHeight / 2 && y + Math.min(c.items.length * 36, 256) + 8 > el.clientHeight })
    }
    const accept = (i: number) => {
        if (!popup) return
        const item = popup.items[i]!
        // 插入后 input 事件会接着给出下一段补全（如命令的下一个参数）
        replace(popup.from, popup.to, item.text + (item.continues ? ' ' : ''))
    }
    const locate = () => {
        const el = area.current!
        const before = text.slice(0, el.selectionStart)
        setAt({ line: before.split('\n').length, col: before.length - before.lastIndexOf('\n') })
    }
    const jump = (line: number) => {
        const el = area.current!
        const starts = text.split('\n').slice(0, line - 1).reduce((n, l) => n + l.length + 1, 0)
        const len = text.split('\n')[line - 1]?.length ?? 0
        el.focus()
        el.setSelectionRange(starts, starts + len)
    }

    const onKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
        e.stopPropagation()
        const el = e.currentTarget
        const { selectionStart: a, selectionEnd: b } = el
        if (popup && !e.nativeEvent.isComposing) {
            const n = popup.items.length
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                e.preventDefault()
                setNavigated(true)
                const sel = (popup.sel + (e.key === 'ArrowDown' ? 1 : n - 1)) % n
                return setPopup({ ...popup, sel })
            }
            if (e.key === 'Tab' || (e.key === 'Enter' && navigated)) {
                e.preventDefault()
                return accept(popup.sel)
            }
            if (e.key === 'Escape') {
                e.preventDefault()
                return setPopup(null)
            }
        }
        if ((e.ctrlKey || e.metaKey) && /^[zy]$/i.test(e.key)) {
            // 撤销 / 重做交给浏览器；先收起补全，避免它指着已变化的文本
            setPopup(null)
        } else if ((e.ctrlKey || e.metaKey) && e.key === ' ') {
            e.preventDefault()
            suggest(text, a, true)
        } else if ((e.ctrlKey || e.metaKey) && e.key === 's') {
            e.preventDefault()
            save()
        } else if (e.key === 'Tab') {
            e.preventDefault()
            replace(a, b, Indent)
        } else if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault()
            const lineStart = text.lastIndexOf('\n', a - 1) + 1
            const current = text.slice(lineStart, a)
            const indent = current.match(/^\s*/)![0] + (current.trimEnd().endsWith('{') ? Indent : '')
            setPopup(null)
            replace(a, b, '\n' + indent)
        } else if (e.key === '}' && /^\s+$/.test(text.slice(text.lastIndexOf('\n', a - 1) + 1, a))) {
            // 在只有缩进的行上输入 }：回退一级
            e.preventDefault()
            const lineStart = text.lastIndexOf('\n', a - 1) + 1
            replace(lineStart, b, text.slice(lineStart, a).replace(/ {1,4}$/, '') + '}')
        }
    }

    return (
        <Window id={`function:${name}`} title={`函数 ${name}${dirty ? ' ●' : ''}`} defaults={defaults(name)} onClose={close}>
            <div className="mod-editor">
                <div className="head">
                    <span className="note">
                        function {name} 执行 · 控制台里 function syntax 查看语法 · # 注释 · param 参数 · {'${表达式}'} 插值
                    </span>
                    <button className="primary" disabled={!valid || !dirty} onClick={save} title="Ctrl+S">
                        保存
                    </button>
                </div>
                <div className="body">
                    <pre className="gutter font-mono" ref={gutter} aria-hidden>
                        {Array.from({ length: lines }, (_, i) => (
                            <span key={i} className={marks.get(i + 1) ?? ''}>
                                {i + 1}
                                {'\n'}
                            </span>
                        ))}
                    </pre>
                    <textarea
                        ref={area}
                        className="font-mono"
                        autoFocus={matchMedia('(pointer: fine)').matches}
                        spellCheck={false}
                        wrap="off"
                        value={text}
                        placeholder={'# 示例：选好天赋、随机分配、开局并推进\npick add 魔法棒\ngoto alloc\nalloc random\nalloc start\nparam 年数 = 5\nlife next ${年数}'}
                        onChange={e => {
                            setText(e.target.value)
                            // 输入、输入法组词、删除时给出补全（与 console 一致）；粘贴、拖入、撤销重做不打扰
                            const type = (e.nativeEvent as InputEvent).inputType ?? ''
                            if (/^(insertFromPaste|insertFromDrop|history)/.test(type) || type === 'insertLineBreak') setPopup(null)
                            else suggest(e.target.value, e.target.selectionStart)
                        }}
                        onBlur={() => setPopup(null)}
                        onKeyDown={onKeyDown}
                        onKeyUp={locate}
                        onClick={() => {
                            setPopup(null)
                            locate()
                        }}
                        onScroll={e => {
                            if (gutter.current) gutter.current.scrollTop = e.currentTarget.scrollTop
                            setPopup(null)
                        }}
                    />
                    {popup && (
                        <ul
                            ref={listRef}
                            className={`suggestions font-mono ${popup.flip ? 'flip' : ''}`}
                            style={{
                                left: `clamp(0px, ${popup.x}px, 100% - 36rem)`,
                                top: popup.y,
                                maxHeight: popup.flip
                                    ? `min(16rem, ${popup.y}px - 1.5em)`
                                    : `min(16rem, 100% - ${popup.y}px)`,
                            }}
                        >
                            {popup.items.map((it, i) => (
                                <li
                                    key={it.text}
                                    className={`${i === popup.sel ? 'selected' : ''} ${it.grade !== undefined ? `grade-${it.grade} graded` : ''}`}
                                    onPointerDown={e => e.preventDefault()}
                                    onClick={() => accept(i)}
                                    onPointerMove={e => {
                                        // 仅在鼠标真正移动时跟随：列表滚动使条目滑到静止的鼠标下时不改变选择
                                        const p = lastPointer.current
                                        if (p && p.x === e.screenX && p.y === e.screenY) return
                                        lastPointer.current = { x: e.screenX, y: e.screenY }
                                        if (i !== popup.sel) {
                                            setPopup({ ...popup, sel: i })
                                            setNavigated(true)
                                        }
                                    }}
                                >
                                    <span className="text">{it.text}</span>
                                    {it.tooltip && <span className="tooltip">{it.tooltip}</span>}
                                </li>
                            ))}
                        </ul>
                    )}
                </div>
                {diagnostics.length > 0 && (
                    <ul className="problems">
                        {diagnostics.map((d, i) => (
                            <li key={i} className={d.level}>
                                <button className="line font-mono" title="跳到这一行" onClick={() => jump(d.line)}>
                                    第 {d.line} 行
                                </button>
                                <span className="message">{d.message}</span>
                            </li>
                        ))}
                    </ul>
                )}
                <div className="status">
                    {!valid && <span className="error">函数名不合法（只能含字母、数字、_ . - /，且不能是 list/show/edit/delete/syntax）</span>}
                    <span className="font-mono">
                        行 {at.line}，列 {at.col}
                    </span>
                    <span>{errors ? `${errors} 处错误` : dirty ? '未保存' : saved === undefined ? '空函数' : '已保存'}</span>
                </div>
            </div>
        </Window>
    )
}
export default FunctionEditor
