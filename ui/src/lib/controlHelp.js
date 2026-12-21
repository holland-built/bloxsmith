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
  parts: {
    label: 'Dashboard · Automation · Reports · Demos',
    what: 'The four parts of Bloxsmith. The other pages of the part you are in are beside the page title. A part you switched off is not shown.',
  },
  'connection-status': {
    label: 'The account name',
    what: 'Press it to switch account. The dot: green is connected with data arriving, amber is connected but nothing came back, red is a locked vault or a failed load.',
  },
  updates: {
    label: 'Update v…',
    what: 'Appears at the top of the screen only when a newer version exists, and nothing is shown there when you are already up to date. Pressing it installs that version and reloads the page.',
  },
  'search-box': {
    label: 'Search',
    what: 'Type an IP address, a network or a name to look it up, a page or job to open it, or a question for the AI. Before you press Enter it says where Enter will take you.',
  },
  help: {
    label: 'Help',
    what: 'Explains the page you are on.',
  },
  'turn-parts': {
    label: 'Parts and settings: the four ticks',
    what: 'Turn a part on or off. Off, its tab goes and nothing in it is read or changed. Nothing is deleted. One part always stays on.',
  },
  theme: {
    label: 'Parts and settings: Look',
    what: 'Light, Auto, or Dark colours. Auto follows your computer and changes whenever your computer does.',
  },
  view: {
    label: 'Parts and settings: Show every panel',
    what: 'Ticked, every panel on a page is open. Not ticked, a page starts with its first answer and the other panels are behind their names.',
  },
  settings: {
    label: 'Parts and settings: Settings',
    what: 'Connections, allowing changes, the Infoblox account, the Axur key, theme and spacing, updates, the dashboard token, and locking the vault.',
  },
  density: {
    label: 'Settings: the two row icons',
    what: 'Under Appearance. Compact fits more rows on screen. Comfortable gives everything more space. Every column and panel stays available.',
  },
  refresh: {
    label: 'The bottom line: Updated and Refresh',
    what: 'The time is when data last arrived. The list sets how often this page reloads its data, or Off to stop. The round arrow reloads it now. Connection and job progress keep updating.',
  },
  'read-with': {
    label: 'The bottom line: Read with',
    what: 'Which way this page was read, the Infoblox MCP or the normal API, and why. Press it for each source.',
  },
  permission: {
    label: 'The bottom line: Changes allowed',
    what: "Whether this account takes changes: Changes allowed, Look only, or Can't tell. Change it in Settings, under Allow changes.",
  },
}
