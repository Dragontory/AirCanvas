import { useDraftInput } from '../../hooks/useDraftInput';
import { MAX_DRAWING_NAME_LENGTH, useEditorStore } from '../../state/editorStore';

export function DrawingNameField() {
  const drawingName = useEditorStore((state) => state.drawingName);
  const renameDrawing = useEditorStore((state) => state.renameDrawing);
  const inputProps = useDraftInput(drawingName, renameDrawing);

  return (
    <input
      {...inputProps}
      aria-label="Drawing name"
      spellCheck={false}
      maxLength={MAX_DRAWING_NAME_LENGTH}
      className="h-7 max-w-[36ch] min-w-[10ch] truncate rounded-md border border-transparent bg-transparent px-2 text-[13px] text-ink-2 transition-colors [field-sizing:content] outline-none hover:bg-hover hover:text-ink focus:border-line-strong focus:bg-app focus:text-ink"
    />
  );
}
