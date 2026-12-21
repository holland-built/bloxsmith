import { useGroups } from './groups.js'

/** 'demo' while the Demos part is ticked, which offers the ready-made examples above a job. */
export const usePurpose = () => (useGroups().demos ? 'demo' : 'network')
