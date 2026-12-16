// Let HeroUI manage placement, focus and dismissal, not a second animation
// on its full-screen wrapper. Only the panel uses the shared CSS entrance.
export function popupProps(props) {
  const { classNames = {} } = props
  return {
    disableAnimation: true,
    classNames: {
      ...classNames,
      base: [classNames.base, !props.disableAnimation && 'talio-popup-panel'].filter(Boolean).join(' '),
    },
  }
}
