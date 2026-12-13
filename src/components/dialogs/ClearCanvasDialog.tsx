import { useEngine } from '../../app/engineContext';
import { isApplePlatform } from '../../app/platform';
import { shortcutLabel } from '../../app/shortcuts';
import { useEditorStore } from '../../state/editorStore';
import { Button } from '../ui/Button';
import { Modal } from '../ui/Modal';

export function ClearCanvasDialog() {
  const engine = useEngine();
  const closeDialog = useEditorStore((state) => state.closeDialog);

  return (
    <Modal titleId="clear-canvas-title" onClose={closeDialog} className="w-[360px] p-5">
      <h2 id="clear-canvas-title" className="text-[15px] font-semibold text-ink">
        Clear canvas?
      </h2>
      <p className="mt-1.5 text-[13px] leading-relaxed text-ink-2">
        All strokes will be removed. You can restore them with Undo (
        {shortcutLabel('undo', isApplePlatform())}).
      </p>
      <div className="mt-5 flex justify-end gap-2">
        {/* Focus starts on Cancel so an accidental Enter never destroys work. */}
        <Button autoFocus onClick={closeDialog}>
          Cancel
        </Button>
        <Button
          variant="danger"
          onClick={() => {
            engine.clear();
            closeDialog();
          }}
        >
          Clear canvas
        </Button>
      </div>
    </Modal>
  );
}
