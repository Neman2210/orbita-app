import type { Editor } from '@tiptap/core';
import { useEditorState } from '@tiptap/react';
import {
  Baseline,
  Bold,
  Heading,
  Highlighter,
  Italic,
  List,
  ListChecks,
  ListOrdered,
  Redo2,
  Strikethrough,
  Underline,
  Undo2,
} from 'lucide-react';
import type { SwatchName } from '@/data';
import { IconButton, Menu } from '@/design';
import { SwatchButton } from '../SwatchButton';
import { isSwatch } from './extensions';
import styles from './Toolbar.module.css';

const swatchOf = (editor: Editor, mark: 'textColor' | 'highlight'): SwatchName | null => {
  const color: unknown = editor.getAttributes(mark).color;
  return isSwatch(color) ? color : null;
};

const levelOf = (editor: Editor) =>
  editor.isActive('heading', { level: 2 }) ? 2 : editor.isActive('heading', { level: 3 }) ? 3 : null;

export function Toolbar({ editor }: { editor: Editor }) {
  const state = useEditorState({
    editor,
    selector: ({ editor: now }) => ({
      level: levelOf(now),
      bold: now.isActive('bold'),
      italic: now.isActive('italic'),
      underline: now.isActive('underline'),
      strike: now.isActive('strike'),
      tasks: now.isActive('taskList'),
      bullets: now.isActive('bulletList'),
      numbers: now.isActive('orderedList'),
      color: swatchOf(now, 'textColor'),
      highlight: swatchOf(now, 'highlight'),
      canUndo: now.can().undo(),
      canRedo: now.can().redo(),
    }),
  });
  const run = () => editor.chain().focus();

  return (
    <div
      role="group"
      aria-label="Форматирование"
      className={styles.bar}
      // Кнопки не забирают фокус у текста: выделение и клавиатура телефона остаются.
      onMouseDown={(event) => event.preventDefault()}
    >
      <Menu
        label="Стиль абзаца"
        items={[
          { label: 'Обычный текст', checked: state.level === null, onSelect: () => run().setParagraph().run() },
          { label: 'Заголовок', checked: state.level === 2, onSelect: () => run().setHeading({ level: 2 }).run() },
          { label: 'Подзаголовок', checked: state.level === 3, onSelect: () => run().setHeading({ level: 3 }).run() },
        ]}
        trigger={(props) => (
          <IconButton
            icon={Heading}
            label="Стиль абзаца"
            active={state.level !== null}
            aria-pressed={undefined}
            {...props}
          />
        )}
      />
      <IconButton icon={ListChecks} label="Чек-лист" active={state.tasks} onClick={() => run().toggleTaskList().run()} />
      <IconButton icon={Bold} label="Жирный" active={state.bold} onClick={() => run().toggleBold().run()} />
      <IconButton icon={Italic} label="Курсив" active={state.italic} onClick={() => run().toggleItalic().run()} />
      <IconButton
        icon={Underline}
        label="Подчёркнутый"
        active={state.underline}
        onClick={() => run().toggleUnderline().run()}
      />
      <IconButton
        icon={Strikethrough}
        label="Зачёркнутый"
        active={state.strike}
        onClick={() => run().toggleStrike().run()}
      />
      <SwatchButton
        icon={Highlighter}
        label="Выделение цветом"
        value={state.highlight}
        onChange={(color) => editor.commands.setSwatch('highlight', color)}
        onPicked={() => editor.commands.focus()}
      />
      <SwatchButton
        icon={Baseline}
        label="Цвет текста"
        value={state.color}
        onChange={(color) => editor.commands.setSwatch('textColor', color)}
        onPicked={() => editor.commands.focus()}
      />
      <IconButton
        icon={List}
        label="Маркированный список"
        active={state.bullets}
        onClick={() => run().toggleBulletList().run()}
      />
      <IconButton
        icon={ListOrdered}
        label="Нумерованный список"
        active={state.numbers}
        onClick={() => run().toggleOrderedList().run()}
      />
      <IconButton icon={Undo2} label="Отменить" disabled={!state.canUndo} onClick={() => run().undo().run()} />
      <IconButton icon={Redo2} label="Повторить" disabled={!state.canRedo} onClick={() => run().redo().run()} />
    </div>
  );
}
