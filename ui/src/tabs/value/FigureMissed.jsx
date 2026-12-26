import Button from '../../components/ax/Button.jsx'

// One figure's failure, beside that figure: why in muted text, then Try
// again. Used when other figures in the panel were read, so the panel itself
// says nothing (missedNote in valueModel.js).
export default function FigureMissed({ onRetry, as: Tag = 'dd' }) {
  return (
    <Tag className="vl-note flex flex-wrap items-center gap-x-2 gap-y-1" data-stat-missed="">
      <span className="text-muted">Infoblox did not answer.</span>
      <Button onClick={onRetry} label="Try again" />
    </Tag>
  )
}
