/**
 * The sidebar's close glyph. An SVG rather than the `×` character because a
 * text glyph's ink sits wherever the font's metrics put it — below the middle
 * of the line box in most fonts — so a flex-centred button still drew it low.
 */
export default function CloseIcon() {
  return (
    <svg
      width="10"
      height="10"
      viewBox="0 0 10 10"
      aria-hidden="true"
      focusable="false"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
    >
      <path d="M1 1L9 9M9 1L1 9" />
    </svg>
  );
}
