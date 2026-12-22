// Keep previews bounded even when a client supplies an arbitrary query value.
export function dashboardPreviewLimit(value) {
  const count = Number(value)
  return Number.isSafeInteger(count) && count > 0 ? Math.min(count, 30) : 5
}

// Shared feeds are fetched before their tabs mount. Budget for the densest
// cards (48px including spacing), allowing space for the dashboard header.
export function dashboardPreviewForHeight(height) {
  return dashboardPreviewLimit(Math.max(5, Math.ceil((height - 160) / 48)))
}
