// The line under a box that says what is wrong with it. The box points at it
// with aria-describedby={id} and aria-invalid, so the reason is read out when
// the cursor lands in the box. One place, so every form says it the same way.
export default function FieldError({ id, children, alert = false }) {
  return <p id={id} role={alert ? 'alert' : undefined} className="text-note text-crit">{children}</p>
}
