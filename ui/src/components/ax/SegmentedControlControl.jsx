import { SegmentedControl, SegmentedControlItem } from '@astryxdesign/core/SegmentedControl'

export default function SegmentedControlControl({ options, className, ...props }) {
  return <SegmentedControl {...props} size="sm" className={`ax-segments ${className}`}>
    {options.map(option => <SegmentedControlItem key={option.value} value={option.value}
      label={option.label} title={option.title} icon={option.icon} isLabelHidden />)}
  </SegmentedControl>
}
