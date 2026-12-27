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
//   - Key order is the order on screen: the left menu, the top bar, Settings,
//     then the bottom line, and the shape test holds it there. A reader is looking at the row while they read this.
// ---------------------------------------------------------------------------

export const CONTROL_HELP = {
  parts: {
    label: 'The left menu',
    what: 'Opens every page. More holds Devices, Reports, Ask AI and Risky names. A part you switched off in Settings is not shown.',
  },
  'connection-status': {
    label: 'The account name',
    what: 'Press it to see every account you can switch to, and pick one. Under the name it says when some data did not load.',
  },
  permission: {
    label: 'Under the account name',
    what: "Whether this account takes changes: Changes allowed, Look only, or Can't tell. Change it in Settings, under Allow changes.",
  },
  settings: {
    label: 'Settings',
    what: 'Look, density and parts first, then connections, allowing changes, other services, updates and security. It says here when an update is ready or failed.',
  },
  updates: {
    label: 'Update v…',
    what: 'Appears at the top of the screen only when a newer version exists, and nothing is shown there when you are already up to date. Pressing it installs that version and reloads the page.',
  },
  'search-box': {
    label: 'Search',
    what: 'Type an IP address, a network or a name to look it up, a page or job to open it, or a question for the AI. Before you press Enter it says where Enter will take you.',
  },
  refresh: {
    label: 'Updated, Refresh and its arrow',
    what: 'The time is when data last arrived. Refresh reloads it now. The arrow sets how often the page reloads by itself, or Off to stop. Connection and job progress keep updating.',
  },
  help: {
    label: 'Help',
    what: 'Explains the page you are on.',
  },
  theme: {
    label: 'Settings, General: Look',
    what: 'Light, Auto, or Dark colors. Auto follows your computer and changes whenever your computer does.',
  },
  density: {
    label: 'Settings, General: Density',
    what: 'Compact fits more rows on screen. Comfortable gives everything more space. Every column and panel stays available.',
  },
  'turn-parts': {
    label: 'Settings, General: Parts',
    what: 'Turn a part on or off. Off, its pages leave the menu and nothing in it is read or changed. Nothing is deleted. One part always stays on.',
  },
  'read-with': {
    label: 'The bottom line: Read with',
    what: 'Which way this page was read, the Infoblox MCP or the normal API, and why. Press it for each source.',
  },
}
