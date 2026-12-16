import { lazy, Suspense, useEffect, useLayoutEffect, useCallback, useRef, useState } from 'react'
import { useAtom, useAtomValue, useSetAtom } from 'jotai'
import { fabAtom, fabPosAtom, prophecyAtom, consoleAtom, prophecyWindowAtom, editorsAtom } from './state'
import { useUnlockGesture } from './gesture'
// 控制台与编辑器（含命令树、脚本语言、拼音词库）按需加载：不开控制台就不下载
const Console = lazy(() => import('./console/Console'))
const FunctionEditor = lazy(() => import('./console/FunctionEditor'))
import ProphecyWindow from './prophecy/ProphecyWindow'
import { frontFrameAtom, useWorkspace, WindowDock } from './window/Window'
import { Size, placeFab, placeMenu } from './window/layout'
import './Mod.css'
import { openEvents } from './openEvents'

function Toggle({ label, desc, on, flip }: { label: string; desc: string; on: boolean; flip: () => void }) {
    return (
        <li className={on ? 'on' : ''} onClick={flip}>
            <span className="label">{label}</span>
            <span className="desc">{desc}</span>
            <span className="switch font-mono">{on ? 'ON' : 'OFF'}</span>
        </li>
    )
}

function Fab({ unlocked }: { unlocked: boolean }) {
    const [saved, save] = useAtom(fabPosAtom)
    const [prophecy, setProphecy] = useAtom(prophecyAtom)
    const [consoleOn, setConsole] = useAtom(consoleAtom)
    const [treeOn, setTree] = useAtom(prophecyWindowAtom)
    const setFab = useSetAtom(fabAtom)
    const [pos, setPos] = useState(saved)
    const [open, setOpen] = useState(unlocked)
    const vp = useWorkspace()
    const front = useAtomValue(frontFrameAtom)
    const button = useRef<HTMLButtonElement>(null)
    const menu = useRef<HTMLUListElement>(null)
    const [moving, setMoving] = useState(false)
    const drag = useRef<{ ox: number; oy: number; sx: number; sy: number; id: number; moved: boolean } | null>(null)
    const { left, top, pinned } = placeFab(pos, vp, moving ? undefined : front)
    const x = vp.x + left
    const y = vp.y + top

    const down = (e: React.PointerEvent<HTMLButtonElement>) => {
        if (!e.isPrimary || e.button !== 0) return
        e.currentTarget.setPointerCapture(e.pointerId)
        drag.current = { id: e.pointerId, ox: e.clientX - left, oy: e.clientY - top, sx: e.clientX, sy: e.clientY, moved: false }
    }
    const move = (e: React.PointerEvent) => {
        const d = drag.current
        if (!d || e.pointerId !== d.id) return
        if (!d.moved && Math.hypot(e.clientX - d.sx, e.clientY - d.sy) < (e.pointerType === 'touch' ? 12 : 5)) return
        setMoving(true)
        d.moved = true
        setPos({ x: e.clientX - d.ox, y: e.clientY - d.oy })
    }
    const up = (e: React.PointerEvent) => {
        const d = drag.current
        if (!d || e.pointerId !== d.id) return
        drag.current = null
        setMoving(false)
        if (d.moved) save({ x: left, y: top })
        else setOpen(o => !o)
    }
    useEffect(() => {
        if (!open) return
        const outside = (e: PointerEvent) => {
            const target = e.target as Node
            if (!button.current?.contains(target) && !menu.current?.contains(target)) setOpen(false)
        }
        document.addEventListener('pointerdown', outside, true)
        return () => document.removeEventListener('pointerdown', outside, true)
    }, [open])
    useLayoutEffect(() => {
        const el = menu.current
        if (!el) return
        const point = placeMenu(left, top, el.offsetWidth, el.offsetHeight, { w: vp.w, h: vp.h })
        el.style.left = vp.x + point.x + 'px'
        el.style.top = vp.y + point.y + 'px'
    }, [open, prophecy, vp.w, vp.h, vp.x, vp.y, left, top])

    const toggleWindow = (on: boolean, set: (value: boolean) => void) => {
        set(!on)
        if (!on) setOpen(false)
    }
    return (
        <>
            <button
                ref={button}
                aria-label="Mod 菜单"
                aria-expanded={open}
                className={`mod-fab ${pinned ? 'pinned' : ''} ${open ? 'open' : ''} ${unlocked ? 'unlocked' : ''} ${prophecy ? 'prophecy' : ''}`}
                style={{ left: x, top: y, width: Size, height: Size }}
                onPointerDown={down}
                onPointerMove={move}
                onPointerUp={up}
                onPointerCancel={() => { drag.current = null; setMoving(false); setPos(saved) }}
            >
                ◈
            </button>
            {open && (
                <ul
                    className="mod-menu"
                    ref={menu}
                    style={{ maxWidth: vp.w - 16, maxHeight: vp.h - 16 }}
                >
                    <Toggle label="预言" desc="揭示隐藏信息与随机的概率" on={prophecy} flip={() => setProphecy(!prophecy)} />
                    {prophecy && <Toggle label="命运之树" desc="逐年展开未来分支" on={treeOn} flip={() => toggleWindow(treeOn, setTree)} />}
                    <Toggle label="控制台" desc="开发调试命令行 · 可指定命运" on={consoleOn} flip={() => toggleWindow(consoleOn, setConsole)} />
                    {import.meta.env.DEV && <li onClick={() => openEvents()}>
                        <span className="label">事件工坊</span>
                        <span className="desc">用当前人生试算与编辑事件 ↗</span>
                    </li>}
                    <li
                        className="hide"
                        onClick={() => {
                            setOpen(false)
                            setFab(false)
                        }}
                    >
                        隐藏悬浮按钮（长按左上角 3 秒可唤出）
                    </li>
                </ul>
            )}
        </>
    )
}

export function Mod() {
    const [fab, setFab] = useAtom(fabAtom)
    const [consoleOn] = useAtom(consoleAtom)
    const [editors] = useAtom(editorsAtom)
    const [prophecy] = useAtom(prophecyAtom)
    const [treeOn] = useAtom(prophecyWindowAtom)
    const [unlocked, setUnlocked] = useState(false)
    const unlock = useCallback(() => {
        setUnlocked(true)
        setFab(true)
    }, [setFab])
    const point = useUnlockGesture(!fab, unlock)
    return (
        <>
            {point && (
                <svg className="mod-hold" style={{ left: point.x, top: point.y }} viewBox="-60 -60 120 120" aria-hidden>
                    <circle r="52" pathLength="1" />
                    <rect x="-32" y="-32" width="64" height="64" />
                    <rect x="-25" y="-25" width="50" height="50" />
                    <path d="M0 -13 13 0 0 13 -13 0Z" />
                </svg>
            )}
            {fab && <Fab unlocked={unlocked} />}
            <WindowDock />
            {prophecy && treeOn && <ProphecyWindow />}
            <Suspense fallback={null}>
                {consoleOn && <Console />}
                {editors.map(name => (
                    <FunctionEditor key={name} name={name} />
                ))}
            </Suspense>
        </>
    )
}
export default Mod
