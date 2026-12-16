import { useEffect, useState } from 'react'

const Hold = 3000
const Tolerance = 20

/** 在捕获阶段观察长按，普通点击和滚动仍交给下方的游戏。 */
export function useUnlockGesture(enabled: boolean, unlock: () => void) {
    const [point, setPoint] = useState<{ x: number; y: number } | null>(null)
    useEffect(() => {
        if (!enabled) return
        let start: PointerEvent | null = null
        let timer: number
        const reset = () => {
            if (!start) return
            clearTimeout(timer)
            start = null
            document.documentElement.classList.remove('mod-holding')
            setPoint(null)
        }
        const begin = (e: PointerEvent) => {
            if (start) return reset()
            if (!e.isPrimary || e.button !== 0 || e.clientX > 96 || e.clientY > 160) return
            start = e
            document.documentElement.classList.add('mod-holding')
            setPoint({ x: Math.max(64, e.clientX), y: Math.max(64, e.clientY) })
            timer = window.setTimeout(() => {
                reset()
                // 解锁后组件会重渲染，仍要吞掉抬手产生的 click，直到下一次按下。
                const clear = () => {
                    window.removeEventListener('click', swallow, true)
                    window.removeEventListener('pointerdown', clear, true)
                }
                const swallow = (event: MouseEvent) => {
                    if (!event.detail) return
                    event.preventDefault()
                    event.stopImmediatePropagation()
                    clear()
                }
                window.addEventListener('click', swallow, true)
                window.addEventListener('pointerdown', clear, true)
                unlock()
            }, Hold)
        }
        const move = (e: PointerEvent) => {
            if (start && e.pointerId === start.pointerId &&
                Math.hypot(e.clientX - start.clientX, e.clientY - start.clientY) > Tolerance) reset()
        }
        const suppress = (e: Event) => {
            if (start) e.preventDefault()
        }
        const controller = new AbortController()
        const options = { capture: true, signal: controller.signal }
        window.addEventListener('pointerdown', begin, options)
        window.addEventListener('pointermove', move, options)
        window.addEventListener('pointerup', reset, options)
        window.addEventListener('pointercancel', reset, options)
        window.addEventListener('contextmenu', suppress, options)
        window.addEventListener('selectstart', suppress, options)
        window.addEventListener('blur', reset, { signal: controller.signal })
        document.addEventListener('visibilitychange', reset, options)
        return () => {
            controller.abort()
            reset()
        }
    }, [enabled, unlock])
    return point
}
