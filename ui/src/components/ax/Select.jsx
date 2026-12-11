import './fields.css'

// The one dropdown every form uses. It is a native <select> drawn with the same
// Astryx edges and focus ring as TextInput (fields.css), so it keeps the
// platform's keyboard, type-ahead and phone picker, and callers keep their
// labels, refs and change events (onChange gets the DOM event, as before).
// Astryx's own Selector is not loaded: it added 343,605 B of JavaScript to
// /#automate?job=network (measured 2026-12-11, 555,768 -> 899,373 B).
export default function Select({ className = '', ...props }) {
  return <select {...props} className={`ax-field ax-select ${className}`} />
}
