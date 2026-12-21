import { createContext } from 'react'

// What the frame tells every page's title: the pages of the part it is in, and
// which one is lit. Empty where a page is drawn outside the frame.
export const FrameTabs = createContext({ part: '', pages: [], lit: '' })
