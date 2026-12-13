// ---------------------------------------------------------------------------
// CONTROL_HELP — one plain-English line per control in the app header.
//
// WHY THIS IS A SEPARATE FILE FROM panelHelp.js. Not tidiness: the two
// dictionaries have different guarantees, and merging them would let the weaker
// one borrow the stronger one's reputation. PANEL_HELP is enforced — every
// panel goes through one shell, so a scanner can prove no panel is missing.
// The header controls have no shell; they are six unrelated components in one
// flex row, and nothing static can prove a seventh has an entry. Keeping them
// apart makes that difference visible at the import line.
//
// WHY IT EXISTS AT ALL. Every control here explained itself only through a
// `title=` hover tooltip, which this codebase already rejects as an affordance
// (see the comment above TabIntro in components/ui.jsx: the nav collapses at
// narrow widths and hover does not exist on touch). The reported symptom was
// exactly that — "I didn't know what the compact was at the top". The two icons
// in the density switch are three lines with air and three lines without; that
// drawing is the entire explanation the control ever gave.
//
// ---------------------------------------------------------------------------
// STYLE GUIDE — same voice as PANEL_HELP, read that file's header too.
//
//   label  What the control is called on screen, or what it looks like when it
//          has no name. A reader matches this against the header by eye, so it
//          has to be what they can see — "The coloured dot", not "ConnStatus".
//
//   what   One or two sentences: what the control does, and what changes when
//          you use it. Say the effect, never just re-read the label back —
//          "Compact fits more rows on screen" earns its place; "sets the
//          density" does not.
//
// Rules:
//   - Plain words. No jargon, no component names, no endpoint names.
//   - Describe only what the control actually does. Saying more would be a
//     promise the app does not keep.
//   - Key order is the header's own left-to-right order, and the shape test
//     holds it there. A reader is looking at the row while they read this.
// ---------------------------------------------------------------------------

export const CONTROL_HELP = {
  'all-pages': {
    label: 'All pages',
    what: 'On a phone, opens the menu: five choices in Novice, or every page in six groups in Advanced. On a wider screen the same menu is down the left side instead.',
  },
  'search-box': {
    label: 'Search or ask',
    what: 'Type an IP address, a network or a name to look it up, or a question for the AI. Before you press Enter it says where Enter will take you.',
  },
  'ask-ai': {
    label: 'Ask AI',
    what: 'Opens the chat. Nothing is sent until you ask. On a phone it is at the foot of the menu.',
  },
  updates: {
    label: 'Update v…',
    what: 'Appears at the top of the screen only when a newer version exists, and nothing is shown there when you are already up to date. Pressing it installs that version and reloads the page.',
  },
  view: {
    label: 'Novice · Advanced',
    what: 'Novice shows five menu choices. Advanced lists every page. The page you are on, what you typed and what you are allowed to change stay the same.',
  },
  theme: {
    label: 'Sun · Monitor · Moon',
    what: 'Light, Auto, or Dark colours. Auto follows your computer and changes whenever your computer does.',
  },
  settings: {
    label: 'Settings',
    what: 'Connections, write access, the Infoblox account, the Axur key, theme and spacing, updates, the dashboard token, and locking the vault. Also at the foot of the menu.',
  },
  purpose: {
    label: 'My real network · Demos and practice',
    what: 'Demos and practice adds examples and a demo space. It is the same choice as in Settings, and changes nothing in your Infoblox. The account beside it stays the same.',
  },
  'connection-status': {
    label: 'The account name',
    what: "The dot: green is connected with data arriving, amber is connected but nothing came back, red is a locked vault or a failed load. Further along: Look only, Changes allowed, or Can't tell.",
  },
  refresh: {
    label: 'Refresh',
    what: 'The time is when data last arrived. The list sets how often this page reloads its data, or Off to stop. Connection and job progress keep updating. The round arrow reloads the page data now.',
  },
  help: {
    label: 'Help',
    what: 'At the foot of the menu. Explains the page you are on.',
  },
  density: {
    label: 'The two row icons',
    what: 'In Settings. Compact fits more rows on screen. Comfortable gives everything more space. It changes spacing. Every column and panel stays available.',
  },
}
