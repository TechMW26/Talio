import { alignAnalyses, projectCompositeDay, readCompositeDay, sourceImageUrl } from '@/lib/compositeDay'

const ist = 'Asia/Kolkata'
const day = '2026-12-25'
const dayBefore = '2026-12-24'
const image = { _id: 'source', user: 'worker', dateString: dayBefore, tiles: [
  { index: 0, capturedAt: '2026-12-24T18:29:59.999Z', originalScreenshotId: 'before' },
  { index: 1, capturedAt: '2026-12-24T18:30:00Z', originalScreenshotId: 'after', x: 960 },
] }

test('reconciles mixed local days without changing the original crop or attaching a split score', async () => {
  const records = [{ ...image, user: 'other' }, image,
    { ...image, _id: 'next', dateString: day, tiles: [
      { index: 0, capturedAt: '2026-12-25T00:00:00Z' }, image.tiles[1],
    ] }]
  const store = { list: jest.fn(async () => ({ records })) }
  const result = await readCompositeDay(store, 'worker', day, ist)
  expect(store.list).toHaveBeenCalledWith('screenshotcomposites', expect.objectContaining({
    filters: [{ field: 'user', operator: '==', value: 'worker' }, { field: 'dateString', operator: 'in', value: expect.arrayContaining([day, dayBefore]) }],
  }))
  expect(result).toMatchObject({ count: 2, first: image.tiles[1].capturedAt, last: '2026-12-25T00:00:00Z', changed: true, analysisDay: null })
  expect(result.entries[0].tile).toMatchObject({ index: 1, x: 960 })
  expect(sourceImageUrl(result.entries[0].source)).toBe('/api/productivity/composite/image?id=source&userId=worker&date=2026-12-24')
  expect(projectCompositeDay(records, 'worker', dayBefore, ist)).toMatchObject({ count: 1, analysisDay: null })
  expect(image.tiles).toHaveLength(2)
})

test('moves a complete archive and its report exactly once', () => {
  const records = [{ ...image, tiles: [image.tiles[1]] }]
  expect(projectCompositeDay(records, 'worker', day, ist)).toMatchObject({ count: 1, analysisDay: dayBefore })
  expect(projectCompositeDay(records, 'worker', dayBefore, ist)).toMatchObject({ count: 0, analysisDay: null })
})

test('date range reports follow whole mosaics without attributing a mixed-day score', () => {
  const docs = [{ dateString: dayBefore, metrics: { score: 75 } }]
  const moved = [{ ...image, tiles: [image.tiles[1]] }]
  expect(alignAnalyses(docs, moved, 'worker', ist, day, day)).toMatchObject([{ dateString: day, metrics: { score: 75 } }])
  expect(alignAnalyses(docs, moved, 'worker', ist, dayBefore, dayBefore)).toEqual([])
  expect(alignAnalyses(docs, [image], 'worker', ist, dayBefore, day)).toEqual([])
  expect(alignAnalyses(docs, [], 'worker', ist, dayBefore, day)).toEqual(docs)
  expect(docs[0].dateString).toBe(dayBefore)
})

test('unknown times remain on the stored day; other company clocks and DST use actual instants', () => {
  const records = [{ ...image, tiles: [{ index: 0, capturedAt: null }, { index: 1, capturedAt: 'invalid' }] }]
  expect(projectCompositeDay(records, 'worker', dayBefore, ist)).toMatchObject({ count: 2, first: null, last: null })
  expect(projectCompositeDay(records, 'worker', day, ist).count).toBe(0)
  expect(projectCompositeDay([image], 'worker', dayBefore, 'America/New_York')).toMatchObject({ count: 2, changed: false })
  const fall = { ...image, dateString: '2026-11-01', tiles: ['05:30', '06:30', '04:59'].map((t, index) => ({ index, capturedAt: '2026-11-01T' + t + ':00Z' })) }
  expect(projectCompositeDay([fall], 'worker', fall.dateString, 'America/New_York').count).toBe(3)
})
