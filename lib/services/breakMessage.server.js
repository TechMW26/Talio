import { generateSmartContent } from '@/lib/promptEngine'

// One generic line per scheduled break. No staff or tenant data in the prompt.
export async function breakMessage(lunch) {
  try {
    const text = await generateSmartContent(lunch ? 'Lunch break is starting.' : 'A short rest break is starting.', {
      feature: 'break-reminder', skipContext: true, skipSaveContext: true,
      skipRefinement: true, thinking: false, maxTokens: 80, timeoutMs: 4500, maxAttempts: 1,
      systemInstruction: 'Write one playful, friendly English phone notification under 100 characters. Invite a screen-free meal for lunch, otherwise a stretch or water. No links, names, quotes, hashtags, exact times, work policies, or pressure. At most one emoji.',
    })
    const line = text.trim()
    if (line.length >= 8 && line.length <= 100 && !/[\r\n<>@]|https?:|www\.|clock[ -]?(?:in|out)/i.test(line)) return line
  } catch { /* Reminders still work without a provider. */ }
  return lunch ? 'Lunch is calling! Give your screen a break and enjoy your meal.' :
    'Tiny reset? Take a stretch, sip some water and let your eyes wander.'
}
