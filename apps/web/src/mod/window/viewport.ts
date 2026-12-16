import { useEffect, useState } from 'react'

function readViewport() {
    const v = window.visualViewport
    return {
        x: v?.offsetLeft ?? 0, y: v?.offsetTop ?? 0,
        w: v?.width ?? window.innerWidth, h: v?.height ?? window.innerHeight,
    }
}

export function useViewport() {
    const [vp, setVp] = useState(readViewport)
    useEffect(() => {
        const update = () => setVp(readViewport())
        window.addEventListener('resize', update)
        window.visualViewport?.addEventListener('resize', update)
        window.visualViewport?.addEventListener('scroll', update)
        return () => {
            window.removeEventListener('resize', update)
            window.visualViewport?.removeEventListener('resize', update)
            window.visualViewport?.removeEventListener('scroll', update)
        }
    }, [])
    return vp
}
