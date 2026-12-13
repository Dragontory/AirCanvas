import { relativeLuminance } from '../../utils/color';
import { cx } from '../../utils/cx';

interface SwatchProps {
  readonly color: string;
  readonly name: string;
  readonly selected: boolean;
  readonly onSelect: (color: string) => void;
  readonly className?: string;
}

export function Swatch({ color, name, selected, onSelect, className }: SwatchProps) {
  // Near-black swatches would vanish against the dark panel without a light ring.
  const isDark = relativeLuminance(color) < 0.03;
  return (
    <button
      type="button"
      aria-label={name}
      aria-pressed={selected}
      title={name}
      onClick={() => {
        onSelect(color);
      }}
      style={{ backgroundColor: color }}
      className={cx(
        'rounded-md ring-inset transition-transform duration-100 hover:scale-110',
        isDark ? 'ring-1 ring-white/20' : 'ring-1 ring-black/20',
        selected && 'outline-2 outline-offset-2 outline-accent',
        className,
      )}
    />
  );
}
