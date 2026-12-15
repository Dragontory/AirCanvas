import { X } from 'lucide-react';
import { Fragment } from 'react';
import { isApplePlatform } from '../../app/platform';
import { formatChord, SHORTCUT_BINDINGS, type ShortcutGroup } from '../../app/shortcuts';
import { useEditorStore } from '../../state/editorStore';
import { IconButton } from '../ui/IconButton';
import { Kbd } from '../ui/Kbd';
import { Modal } from '../ui/Modal';

const GROUPS: readonly ShortcutGroup[] = ['File', 'Tools', 'Edit', 'View', 'Camera', '3D'];

export function ShortcutsDialog() {
  const closeDialog = useEditorStore((state) => state.closeDialog);
  const apple = isApplePlatform();

  return (
    <Modal titleId="shortcuts-title" onClose={closeDialog} className="w-[440px] max-w-full">
      <div className="flex items-center justify-between border-b border-line py-2 pr-2 pl-5">
        <h2 id="shortcuts-title" className="text-[14px] font-semibold text-ink">
          Keyboard shortcuts
        </h2>
        <IconButton icon={X} label="Close" size="sm" onClick={closeDialog} />
      </div>
      <div className="max-h-[70vh] overflow-y-auto px-5 py-4">
        {GROUPS.map((group) => (
          <section key={group} className="mb-4 last:mb-0">
            <h3 className="mb-2 text-[11px] font-semibold tracking-[0.06em] text-ink-3 uppercase">
              {group}
            </h3>
            <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-2 text-[13px]">
              {SHORTCUT_BINDINGS.filter((binding) => binding.group === group).map((binding) => (
                <Fragment key={binding.id}>
                  <dt className="text-ink-2">{binding.description}</dt>
                  <dd className="flex items-center justify-end gap-1.5">
                    {binding.chords.map((chord, index) => (
                      <span key={index} className="flex items-center gap-1">
                        {index > 0 && <span className="text-[11px] text-ink-3">or</span>}
                        {formatChord(chord, apple).map((part) => (
                          <Kbd key={part}>{part}</Kbd>
                        ))}
                      </span>
                    ))}
                  </dd>
                </Fragment>
              ))}
            </dl>
          </section>
        ))}
      </div>
    </Modal>
  );
}
