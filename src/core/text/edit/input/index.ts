// What people type in a browser, for applications that draw their text themselves.
//
//   const field = new TextField({
//     read: () => fieldOf(editor.document, editor.selection),
//     type: (typing) => run((document, selection) => typeOver(document, selection, typing, typeText), 'typing'),
//     input: (input, event) => …,           // Enter, Backspace, Ctrl+B, paste…: `doInput` of word/edit knows what to do
//   });
//   canvas.after(field.element);
//   editor.on(() => field.refresh());
//
// `EditorInput` does all of it, with keys, the pointer and the clipboard, for an application that says in its `Commands` what
// each comes to. For Word documents that is word/input, for presentations slides/input.
export { listenToClipboard, type Clipboard, type ClipboardOptions } from './clipboard.ts';
export { EditorInput, type Command, type Commands, type EditorInputOptions, type Pinching, type Pointer } from './editor-input.ts';
export { isMac, pressOf, type Goal, type KeyPress, type Press } from './keys.ts';
export { inputOf, type Input, type Toggled } from './kinds.ts';
export { isBefore, selectTo } from './pointing.ts';
export { TextField, type TextFieldOptions } from './text-field.ts';
export { pinchOf, Touches, type Finger, type Pinch, type TouchUser } from './touch.ts';
export { fieldOf, isNothing, typeOver, typingOf, walk, type Field, type Typing } from './typing.ts';
