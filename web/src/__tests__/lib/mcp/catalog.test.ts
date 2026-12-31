/**
 * @jest-environment node
 */
import { mentorFixtures } from '@/lib/mcp/__fixtures__/mentors'

jest.mock('@/server/mentors-data', () => ({
  getAllMentors: jest.fn(),
}))

import { getAllMentors } from '@/server/mentors-data'
import {
  getMentorProfile,
  htmlToText,
  parsePrice,
  queryTerms,
  resetCatalogCache,
  searchMentors,
} from '@/lib/mcp/catalog'

const mockGetAllMentors = getAllMentors as jest.Mock

beforeEach(() => {
  resetCatalogCache()
  mockGetAllMentors.mockReset()
  mockGetAllMentors.mockResolvedValue(mentorFixtures)
})

describe('parsePrice', () => {
  it('reads free, fixed and negotiable prices', () => {
    expect(parsePrice('Бесплатно')).toEqual({ type: 'free', rub: 0 })
    expect(parsePrice('5000 руб')).toEqual({ type: 'fixed', rub: 5000 })
    expect(parsePrice('По договоренности')).toEqual({ type: 'negotiable', rub: null })
  })
})

describe('htmlToText', () => {
  it('strips tags, keeps line structure and decodes entities', () => {
    expect(htmlToText('<p>A &amp; B</p><ul><li>Go</li><li>K8s</li></ul>')).toBe(
      'A & B\n• Go\n• K8s'
    )
    expect(htmlToText('<script>alert(1)</script>Hi')).toBe('Hi')
  })
})

describe('queryTerms', () => {
  it('splits on commas, or on spaces when there are none', () => {
    expect(queryTerms('Golang, System Design')).toEqual(['golang', 'system design'])
    expect(queryTerms('go kubernetes')).toEqual(['go', 'kubernetes'])
    expect(queryTerms('Ёлка')).toEqual(['елка'])
    expect(queryTerms('  ')).toEqual([])
  })
})

describe('searchMentors', () => {
  it('only asks for visible mentors and drops any that slip through', async () => {
    const result = await searchMentors({})
    expect(mockGetAllMentors).toHaveBeenCalledWith({ onlyVisible: true })
    expect(result.mentors.map((m) => m.slug)).not.toContain('hidden-4')
    expect(result.total).toBe(3)
  })

  it('keeps the website order when there is no query', async () => {
    const result = await searchMentors({})
    expect(result.mentors.map((m) => m.slug)).toEqual([
      'anna-smirnova-2',
      'ivan-petrov-1',
      'oleg-3',
    ])
  })

  it('ranks profile-field matches above bio-only matches', async () => {
    const result = await searchMentors({ query: 'go' })
    // Ivan has Go in his skills; Oleg only mentions Go in his bio.
    expect(result.mentors.map((m) => m.slug)).toEqual(['ivan-petrov-1', 'oleg-3'])
  })

  it('matches short terms as whole words and longer terms at word starts', async () => {
    mockGetAllMentors.mockResolvedValue([
      {
        ...mentorFixtures[0],
        slug: 'a',
        job: 'SRE',
        competencies: 'Google Cloud, Golang',
        about: '',
        description: '',
        tags: ['Backend'],
      },
      { ...mentorFixtures[1], slug: 'b', competencies: 'C++, Go.', description: '' },
      {
        ...mentorFixtures[2],
        slug: 'c',
        competencies: 'Python',
        about: 'Готовлю к собеседованиям',
      },
    ])
    expect((await searchMentors({ query: 'go' })).mentors.map((m) => m.slug)).toEqual(['b'])
    expect((await searchMentors({ query: 'golang' })).mentors.map((m) => m.slug)).toEqual(['a'])
    expect((await searchMentors({ query: 'c++' })).mentors.map((m) => m.slug)).toEqual(['b'])
    expect((await searchMentors({ query: 'собеседован' })).mentors.map((m) => m.slug)).toEqual([
      'c',
    ])
    expect((await searchMentors({ query: 'еседование' })).total).toBe(0)
  })

  it('matches Russian text in the bio', async () => {
    const result = await searchMentors({ query: 'собеседование' })
    expect(result.mentors.map((m) => m.slug)).toEqual(['ivan-petrov-1'])
  })

  it('filters by tags (all must match), category and experience', async () => {
    expect((await searchMentors({ tags: ['Backend', 'System Design'] })).total).toBe(1)
    expect((await searchMentors({ tags: ['Backend', 'Аналитика'] })).total).toBe(0)
    expect((await searchMentors({ category: 'Management' })).mentors[0].slug).toBe(
      'anna-smirnova-2'
    )
    expect((await searchMentors({ experience: ['10+'] })).total).toBe(2)
  })

  it('filters by price: free included, negotiable only on request', async () => {
    expect((await searchMentors({ max_price_rub: 0 })).mentors.map((m) => m.slug)).toEqual([
      'anna-smirnova-2',
    ])
    expect((await searchMentors({ max_price_rub: 3000 })).total).toBe(2)
    expect((await searchMentors({ max_price_rub: 3000, include_negotiable: true })).total).toBe(3)
  })

  it('caps the number of results but reports the total', async () => {
    const result = await searchMentors({ limit: 1 })
    expect(result.mentors).toHaveLength(1)
    expect(result.total).toBe(3)
  })

  it('never exposes calendar links or internal ids', async () => {
    const result = await searchMentors({})
    const json = JSON.stringify(result)
    expect(json).not.toContain('calendly.com/private-link')
    expect(json).not.toContain('secret-uuid')
    expect(result.mentors[0].request_url).toMatch(/\/mentor\/anna-smirnova-2\/contact\?/)
  })

  it('serves the cached catalog without refetching', async () => {
    await searchMentors({})
    await searchMentors({ query: 'go' })
    expect(mockGetAllMentors).toHaveBeenCalledTimes(1)
  })

  it('propagates a failure when there is nothing cached', async () => {
    mockGetAllMentors.mockRejectedValueOnce(new Error('down'))
    await expect(searchMentors({})).rejects.toThrow('down')
  })
})

describe('getMentorProfile', () => {
  it('returns plain-text profile fields', async () => {
    const profile = await getMentorProfile('IVAN-PETROV-1')
    expect(profile?.help_with).toBe('Помогу с собеседованием & system design')
    expect(profile?.about).toBe('10 лет в бэкенде\n• Go\n• Kubernetes')
    expect(profile).not.toHaveProperty('calendarUrl')
  })

  it('derives sponsors from tags, whatever shape the API sends', async () => {
    mockGetAllMentors.mockResolvedValue([
      { ...mentorFixtures[0], sponsors: 'none', tags: ['Backend'] },
      { ...mentorFixtures[1], sponsors: 'Эксперт Авито', tags: ['Backend', 'Эксперт Авито'] },
    ])
    expect((await getMentorProfile('ivan-petrov-1'))?.sponsors).toEqual([])
    expect((await getMentorProfile('anna-smirnova-2'))?.sponsors).toEqual(['Эксперт Авито'])
  })

  it('returns null for unknown or hidden mentors', async () => {
    expect(await getMentorProfile('nobody')).toBeNull()
    expect(await getMentorProfile('hidden-4')).toBeNull()
  })
})
