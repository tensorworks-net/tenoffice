// What people type in a browser, for applications that draw their text themselves.
//
//   const field = new TextField({
//     read: () => fieldOf(editor.document, editor.selection),
//     type: (typing) => run((document, selection) => typeOver(document, selection, typing, typeText), 'typing'),
//     input: (input, event) => …,           // Enter, Backspace, Ctrl+B, paste…: `doInput` of word/edit knows what to do
//   });
//   canvas.after(field.element);
//   editor.on(() => field.refresh());
export { inputOf, type Input, type Toggled } from './kinds.ts';
export { TextField, type TextFieldOptions } from './text-field.ts';
export { fieldOf, isNothing, typeOver, typingOf, walk, type Field, type Typing } from './typing.ts';
