import { Pause, Play } from 'lucide-react';
import { useState } from 'react';
import { arStore, canFreezeArVideo, useArStore } from '../../ar/arStore';
import { useTrackingState } from '../../app/trackingContext';
import { AR_VIDEO_OPACITY_RANGE, useEditorStore } from '../../state/editorStore';
import { Button } from '../ui/Button';
import { Slider } from '../ui/Slider';
import { Switch } from '../ui/Switch';
import { Field } from './Field';
import { InspectorSection } from './InspectorSection';

/** AR mode settings, shown in place of the canvas background and grid. */
export function ArSection() {
  const opacity = useEditorStore((state) => state.arVideoOpacity);
  const showSkeleton = useEditorStore((state) => state.arShowSkeleton);
  const setOpacity = useEditorStore((state) => state.setArVideoOpacity);
  const setShowSkeleton = useEditorStore((state) => state.setArShowSkeleton);
  const frozen = useArStore((state) => state.frozen !== null);
  const cameraLive = useTrackingState(
    (state) => state.source === 'camera' && state.camera.status === 'live',
  );
  const [failed, setFailed] = useState(false);
  const percent = Math.round(opacity * 100);

  return (
    <InspectorSection title="AR camera">
      <Field label="Camera image">
        <Button
          className="w-full justify-center"
          disabled={!frozen && !cameraLive}
          onClick={() => {
            if (!frozen && !canFreezeArVideo()) {
              setFailed(true);
              return;
            }
            setFailed(false);
            arStore.getState().toggleFreeze();
          }}
        >
          {frozen ? <Play size={14} aria-hidden="true" /> : <Pause size={14} aria-hidden="true" />}
          {frozen ? 'Resume live image' : 'Freeze image'}
        </Button>
        {failed && !frozen && (
          <p className="mt-1.5 text-[11px] text-ink-3">The camera has no image yet. Try again.</p>
        )}
      </Field>
      <Field label="Video opacity" value={`${percent}%`}>
        <Slider
          label="Video opacity"
          min={AR_VIDEO_OPACITY_RANGE[0]}
          max={AR_VIDEO_OPACITY_RANGE[1]}
          step={0.05}
          value={opacity}
          valueText={`${percent} percent`}
          onChange={setOpacity}
        />
      </Field>
      <div className="mt-2.5">
        <Switch label="Show hand skeleton" checked={showSkeleton} onChange={setShowSkeleton} />
      </div>
      <p className="mt-2 text-[11px] leading-relaxed text-ink-3">
        Ink stays where you draw it on the screen. It does not follow objects when the camera or the
        scene moves. Frozen images are never saved with the drawing.
      </p>
    </InspectorSection>
  );
}
