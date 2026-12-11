import { Banner } from '@astryxdesign/core/Banner'

export default function StatusBannerControl(props) {
  // The picked preview has no error-banner design. Retain today's wrapping
  // line and centred panel; Banner adds no dismiss or collapse controls.
  return <Banner status="error" className="ax-status-banner" title={<div {...props} />} />
}
