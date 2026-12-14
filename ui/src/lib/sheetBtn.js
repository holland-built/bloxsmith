import { FOCUS_RING } from '../components/ui.jsx'

// The button of a "could not load" message and of the Settings wait. Made when
// drawn, because ui.jsx itself imports that message (components/LoadBoundary.jsx).
export const sheetBtn = () => `px-2.5 py-1 rounded-control border border-border text-copy text-txt cursor-pointer hover:border-border-hover ${FOCUS_RING}`
