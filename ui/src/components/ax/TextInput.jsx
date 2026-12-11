import './fields.css'

// The one text field every form uses. It is a native <input> or <textarea>
// drawn to match Astryx TextInput/TextArea at size sm (fields.css), so callers
// keep their labels, refs, events, autocomplete and Enter-to-submit. Astryx's
// own TextInput is not loaded: it cost about 311 KB of JavaScript per page.
export default function TextInput({ multiline = false, className = '', ...props }) {
  const Tag = multiline ? 'textarea' : 'input'
  return <Tag {...props} className={`ax-field ${multiline ? 'ax-textarea' : 'ax-input'} ${className}`} />
}
