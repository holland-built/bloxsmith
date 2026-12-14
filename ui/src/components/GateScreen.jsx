// The box every screen before the app is drawn in, and its main button (VaultGate.jsx).
export const btnCls =
  'w-full mt-4 px-2.5 py-1.5 rounded-control bg-accent border border-accent text-on-accent text-copy font-medium disabled:opacity-50'

export default function Screen({ children }) {
  return (
    <div className="fixed inset-0 z-[200] flex items-center justify-center bg-bg px-6">
      <div className="w-[360px] max-w-full bg-card border border-card-border rounded-surface p-8">{children}</div>
    </div>
  )
}
