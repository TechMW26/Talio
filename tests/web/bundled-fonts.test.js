import fs from 'node:fs'
import path from 'node:path'

test('root layout bundles existing font families without build-time Google requests', () => {
  const source = fs.readFileSync(path.join(process.cwd(), 'app/layout.js'), 'utf8')
  expect(source).toContain("from 'next/font/local'")
  expect(source).not.toContain("from 'next/font/google'")
  for (const name of ['Inter', 'Montserrat']) {
    const bytes = fs.readFileSync(path.join(process.cwd(), `app/fonts/${name}-Variable.ttf`))
    expect(bytes.readUInt32BE(0)).toBe(0x00010000)
    expect(bytes.length).toBeGreaterThan(10_000)
    expect(fs.readFileSync(path.join(process.cwd(), `app/fonts/${name}-OFL.txt`), 'utf8')).toMatch(/SIL OPEN FONT LICENSE/)
  }
  expect(source).toContain("variable: '--font-inter'")
  expect(source).toContain("variable: '--font-montserrat'")
})
