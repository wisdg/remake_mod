import { test, expect, describe } from 'vitest'
import { rank, bestRank } from './pinyin'

describe('拼音搜索', () => {
    test('全拼、首字母、混写、最后一个字写前缀', () => {
        expect(rank('yemian', '页面')).toBe(2)
        expect(rank('ym', '页面')).toBe(2)
        expect(rank('ymian', '页面')).toBe(2)
        expect(rank('yem', '页面')).toBe(2)
        expect(rank('zhongw', '中文')).toBe(2)
        expect(rank('zw', '中文')).toBe(2)
        expect(rank('zhw', '中文')).toBe(2) // 声母 zh + 首字母
        expect(rank('mfb', '魔法棒')).toBe(2)
        expect(rank('mofab', '魔法棒')).toBe(2)
    })
    test('子串：从词中间的字起也能搜到（排在前缀匹配之后）', () => {
        expect(rank('fb', '魔法棒')).toBe(3)
        expect(rank('fabang', '魔法棒')).toBe(3)
        expect(rank('mfb', '魔法棒')).toBeLessThan(rank('fb', '魔法棒'))
    })
    test('多音字取全部读音；ü 可写 v 或 u', () => {
        expect(rank('zhongkai', '重开')).toBe(2)
        expect(rank('chongkai', '重开')).toBe(2)
        expect(rank('lv', '吕布')).toBe(2)
        expect(rank('lu', '吕布')).toBe(2)
    })
    test('字面匹配优先；不匹配返回 -1；查询含汉字时只做字面匹配', () => {
        expect(rank('魔法', '魔法棒')).toBe(0)
        expect(rank('法棒', '魔法棒')).toBe(1)
        expect(rank('page', 'page')).toBe(0)
        expect(rank('ab', '魔法棒')).toBe(-1)
        expect(rank('魔fa', '魔法棒')).toBe(-1)
        expect(rank('', '任意')).toBe(0)
        expect(rank('yem', 'life')).toBe(-1)
    })
    test('英文名与中文名混排：has_talent 之类走字面', () => {
        expect(rank('has', 'has_talent')).toBe(0)
        expect(bestRank('ym', ['page', '页面'])).toBe(2)
        expect(bestRank('xx', ['page', '页面'])).toBe(-1)
    })
})
