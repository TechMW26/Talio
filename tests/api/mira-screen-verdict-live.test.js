// Opt in explicitly. Only these two synthetic calculator frames leave the
// test process. No device capture, workplace records or desktop actions.
import sharp from 'sharp'
import { requestAgentSModel } from '@/lib/ai/agentSProxy'
import { parseScreenVerdict } from '@/lib/ai/miraScreenVerdict'

const live = process.env.MIRA_SCREEN_VERDICT_LIVE === '1' ? test : test.skip
live.each([['42', 'verified'], ['47', 'incomplete']])('visual gate judges the displayed total %s', async (total, status) => {
  require('dotenv').config({ path: '.env.local', quiet: true })
  const fixture = '<svg width="640" height="320" xmlns="http://www.w3.org/2000/svg">' +
    '<rect width="640" height="320" fill="#20232a"/><g fill="#fff" font-family="sans-serif">' +
    '<text x="35" y="55" font-size="30">Calculator</text>' +
    '<text x="450" y="142" font-size="35">6 × 7 =</text>' +
    '<text x="450" y="260" font-size="96">' + total + '</text></g></svg>'
  const image = await sharp(Buffer.from(fixture)).jpeg().toBuffer()
  const messages = [{ role: 'user', content: [{ type: 'image_url', image_url: { url: 'data:image/jpeg;base64,' + image.toString('base64') } }] }]
  const raw = await requestAgentSModel(messages, { verificationGoal: 'Display the result of 6 times 7 (42) in Calculator.' })
  expect(parseScreenVerdict(raw).status).toBe(status)
}, 65000)
