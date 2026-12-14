import {
  SHAPE_SENSITIVITIES,
  SHAPE_SENSITIVITY_LABELS,
  type ShapeSensitivity,
} from '../../recognition/shapeRecognition';
import { useEditorStore } from '../../state/editorStore';
import { SegmentedControl } from '../ui/SegmentedControl';
import { Switch } from '../ui/Switch';
import { Field } from './Field';
import { InspectorSection } from './InspectorSection';

const SENSITIVITY_OPTIONS = SHAPE_SENSITIVITIES.map((value) => ({
  value,
  label: SHAPE_SENSITIVITY_LABELS[value],
}));

const SENSITIVITY_HINTS: Readonly<Record<ShapeSensitivity, string>> = {
  low: 'Only careful, clearly drawn shapes are recognised.',
  medium: 'Recognises shapes drawn reasonably neatly.',
  high: 'Also recognises rough shapes and wider gaps.',
};

/** Shape recognition: off by default, and only ever a suggestion. */
export function SmartShapesSection() {
  const enabled = useEditorStore((state) => state.smartShapes);
  const sensitivity = useEditorStore((state) => state.shapeSensitivity);
  const setSmartShapes = useEditorStore((state) => state.setSmartShapes);
  const setShapeSensitivity = useEditorStore((state) => state.setShapeSensitivity);

  return (
    <InspectorSection title="Smart shapes">
      <Switch
        label="Suggest shapes"
        description="Offers a clean line, circle, ellipse, rectangle, triangle or polygon after you draw one by hand."
        checked={enabled}
        onChange={setSmartShapes}
      />
      {enabled && (
        <Field label="Sensitivity">
          <SegmentedControl
            label="Shape sensitivity"
            options={SENSITIVITY_OPTIONS}
            value={sensitivity}
            onChange={setShapeSensitivity}
          />
          <p className="mt-1.5 text-[11px] leading-relaxed text-ink-3">
            {SENSITIVITY_HINTS[sensitivity]} Nothing changes until you choose Convert.
          </p>
        </Field>
      )}
    </InspectorSection>
  );
}
