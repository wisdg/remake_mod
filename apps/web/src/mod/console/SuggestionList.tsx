import { useLayoutEffect, useRef, type CSSProperties } from 'react'
import type { Suggestion } from './brigadier'

interface Props {
    items: Omit<Suggestion, 'start' | 'end'>[]
    selected: number
    onSelect: (i: number) => void
    onAccept: (i: number) => void
    style: CSSProperties
    flip?: boolean
}

/** 控制台与脚本编辑器共用的候选列表。按下时保留输入焦点，键盘滚动时不抢选中项。 */
export function SuggestionList({ items, selected, onSelect, onAccept, style, flip }: Props) {
    const list = useRef<HTMLUListElement>(null)
    const pointer = useRef<{ x: number; y: number } | null>(null)
    useLayoutEffect(() => {
        list.current?.children[selected]?.scrollIntoView({ block: 'nearest' })
    }, [selected, items])
    return (
        <ul ref={list} className={`suggestions font-mono${flip ? ' flip' : ''}`} style={style}>
            {items.map((item, i) => (
                <li
                    key={i}
                    className={`${i === selected ? 'selected' : ''} ${item.grade !== undefined ? `grade-${item.grade} graded` : ''}`}
                    onPointerDown={e => e.preventDefault()}
                    onClick={() => onAccept(i)}
                    onPointerMove={e => {
                        const p = pointer.current
                        if (p && p.x === e.screenX && p.y === e.screenY) return
                        pointer.current = { x: e.screenX, y: e.screenY }
                        if (i !== selected) onSelect(i)
                    }}
                >
                    <span className="text">{item.text}</span>
                    {item.tooltip && <span className="tooltip">{item.tooltip}</span>}
                </li>
            ))}
        </ul>
    )
}
