import { isApplePlatform } from '../../app/platform';
import { Kbd } from '../ui/Kbd';
import { InspectorSection } from './InspectorSection';

const apple = isApplePlatform();

const HINTS: readonly { keys: readonly string[]; action: string }[] = [
  { keys: ['Drag'], action: 'Pan' },
  { keys: ['Wheel'], action: 'Pan (Shift: sideways)' },
  { keys: [apple ? '⌘' : 'Ctrl', 'Wheel'], action: 'Zoom at cursor' },
  { keys: ['Pinch'], action: 'Zoom (trackpad)' },
  { keys: [apple ? '⌥' : 'Alt', 'Wheel'], action: 'Rotate' },
  { keys: ['Space'], action: 'Hold to pan with any tool' },
];

export function NavigationSection() {
  return (
    <InspectorSection title="Navigation">
      <dl className="grid grid-cols-[auto_1fr] items-center gap-x-3 gap-y-2 text-xs">
        {HINTS.map((hint) => (
          <div key={hint.action} className="contents">
            <dt className="flex gap-1">
              {hint.keys.map((key) => (
                <Kbd key={key}>{key}</Kbd>
              ))}
            </dt>
            <dd className="text-ink-2">{hint.action}</dd>
          </div>
        ))}
      </dl>
    </InspectorSection>
  );
}
