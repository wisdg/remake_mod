import { expect, test } from 'vitest'
import { fit, placeFab, placeMenu, Size } from './layout'

const screen = { w: 390, h: 844 }

test('键盘收起后仍然使用原来的窗口尺寸', () => {
    const saved = { x: 16, y: 406, w: 358, h: 422, mode: 'normal' }
    expect(fit(saved, { w: 390, h: 300 })).toEqual({ ...saved, y: 0, h: 300 })
    expect(fit(saved, screen)).toEqual({ x: 16, y: 406, w: 358, h: 422, mode: 'normal' })
})

test('切换到小屏时标题栏和关闭按钮留在屏内', () => {
    expect(fit({ x: 700, y: 600, w: 560, h: 620 }, { w: 320, h: 480 }))
        .toEqual({ x: 0, y: 0, w: 320, h: 480 })
})

test('悬浮按钮避开普通窗口，最大化时停靠在标题栏', () => {
    const pos = { x: 16, y: 96 }
    const frame = { x: 16, y: 64, w: 358, h: 500 }
    expect(placeFab(pos, screen, frame).top + Size).toBeLessThan(frame.y)
    expect(placeFab(pos, screen, { ...screen, x: 0, y: 0 })).toEqual({ left: 0, top: 0, pinned: true })
    expect(placeFab(pos, screen)).toEqual({ left: 16, top: 96, pinned: false })
})

test('悬浮按钮在边角或屏幕中央时菜单仍在可视区域内', () => {
    for (const vp of [screen, { w: 320, h: 480 }, { w: 844, h: 300 }]) {
        for (const left of [0, vp.w / 2, vp.w - Size]) {
            for (const top of [0, vp.h / 2, vp.h - Size]) {
                const { x, y } = placeMenu(left, top, 254, 228, vp)
                expect(x).toBeGreaterThanOrEqual(8)
                expect(y).toBeGreaterThanOrEqual(8)
                expect(x + 254).toBeLessThanOrEqual(vp.w - 8)
                expect(y + 228).toBeLessThanOrEqual(vp.h - 8)
            }
        }
    }
})
