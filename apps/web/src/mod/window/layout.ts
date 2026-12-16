export const Size = 44
const clamp = (v: number, max: number) => Math.max(0, Math.min(v, max))

interface Size2D { w: number; h: number }
interface Point { x: number; y: number }
export type Frame = Point & Size2D

export function placeFab(pos: Point, vp: Size2D, front?: Frame) {
    // 临时避开最上层窗口，不改写玩家保存的位置。无空位时借用标题栏左端。
    let left = clamp(pos.x, vp.w - Size)
    let top = clamp(pos.y, vp.h - Size)
    let pinned = false
    if (front && left + Size > front.x && left < front.x + front.w &&
        top + Size > front.y && top < front.y + front.h) {
        if (front.y >= Size + 8) top = front.y - Size - 8
        else if (front.x >= Size + 8) left = front.x - Size - 8
        else if (front.y + front.h + Size + 8 <= vp.h) top = front.y + front.h + 8
        else if (front.x + front.w + Size + 8 <= vp.w) left = front.x + front.w + 8
        else {
            left = front.x
            top = front.y
            pinned = true
        }
    }
    return { left, top, pinned }
}

export function placeMenu(left: number, top: number, w: number, h: number, vp: Size2D) {
    const beside = left + Size + w + 16 <= vp.w || left >= w + 16
    const mx = !beside ? left : left >= w + 16 ? left - w - 8 : left + Size + 8
    const my = beside ? top : top + Size + h + 16 <= vp.h ? top + Size + 8 : top - h - 8
    return { x: 8 + clamp(mx - 8, vp.w - w - 16), y: 8 + clamp(my - 8, vp.h - h - 16) }
}

export const MinW = 280
export const MinH = 180

export function fit<T extends Frame>(g: T, vp: Size2D): T {
    const w = Math.min(Math.max(g.w, MinW), vp.w)
    const h = Math.min(Math.max(g.h, MinH), vp.h)
    const x = Math.min(Math.max(g.x, 0), vp.w - w)
    const y = Math.min(Math.max(g.y, 0), vp.h - h)
    return { ...g, x, y, w, h }
}
