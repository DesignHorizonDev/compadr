// The correction of a declared feature: a form in the right column of its
// page, which adds one commit to the draft. Only the entry of the feature in
// features.yml changes.
import { useEffect, useId, useRef, useState } from 'react'
import type { DriftReport, Feature } from '@compadr/format'
import { FEATURE_GLOSSARY, isCodePath } from '@compadr/format'
import { decisionLabelIn } from '../drift/signals.ts'
import { AddToDraftButton, useDraft } from '../drafts/draft-context.tsx'
import { Button, Card } from '../ui/index.ts'

export function FeatureForm({
  report,
  feature,
  pathsFocus = 0,
  onClose,
}: {
  report: DriftReport
  feature: Feature
  /**
   * A number that changes each time the page asks for the paths: the field
   * "Paths" then takes the focus, and what the person typed stays.
   */
  pathsFocus?: number
  onClose: () => void
}) {
  const { feature: correct } = useDraft()
  const id = useId()
  const pathsField = useRef<HTMLTextAreaElement>(null)
  useEffect(() => {
    if (pathsFocus > 0) pathsField.current?.focus()
  }, [pathsFocus])
  const [label, setLabel] = useState(feature.label)
  const [description, setDescription] = useState(feature.description ?? '')
  const [paths, setPaths] = useState((feature.paths ?? []).join('\n'))
  // A main decision that the folder does not hold has no line in the list:
  // the form shows None, and sends it.
  const [main, setMain] = useState(
    feature.main !== null && feature.decisions.includes(feature.main)
      ? feature.main
      : null
  )
  const outside = paths
    .split('\n')
    .map(path => path.trim())
    .filter(path => path !== '' && !isCodePath(path))
  const name = decisionLabelIn(report.decisions)
  const titles = new Map(report.decisions.map(d => [d.number, d.title]))
  return (
    <Card title="Edit the feature" description="One commit in the draft">
      <form className="feature-form" onSubmit={event => event.preventDefault()}>
        <label htmlFor={`${id}-label`}>Label</label>
        <input
          id={`${id}-label`}
          className="select"
          // On a narrow screen the form sits below the decisions: the focus
          // brings it into view.
          autoFocus={pathsFocus === 0}
          value={label}
          onChange={event => setLabel(event.target.value)}
        />
        <label htmlFor={`${id}-description`}>Description</label>
        <textarea
          id={`${id}-description`}
          className="select"
          rows={4}
          value={description}
          onChange={event => setDescription(event.target.value)}
        />
        <label htmlFor={`${id}-paths`}>Paths, one per line</label>
        <textarea
          id={`${id}-paths`}
          className="select"
          ref={pathsField}
          rows={4}
          value={paths}
          onChange={event => setPaths(event.target.value)}
        />
        {outside.length > 0 && (
          <ul className="hint" role="alert">
            {outside.map(path => (
              <li key={path}>
                <code>{path}</code> is absolute or leaves the repository: the
                glossary would not read it.
              </li>
            ))}
          </ul>
        )}
        <label htmlFor={`${id}-main`}>Main decision</label>
        <select
          id={`${id}-main`}
          className="select"
          value={main ?? ''}
          onChange={event =>
            setMain(
              event.target.value === '' ? null : Number(event.target.value)
            )
          }
        >
          <option value="">None</option>
          {feature.decisions.map(number => (
            <option key={number} value={number}>
              {name(number)} {titles.get(number)}
            </option>
          ))}
        </select>
        <p className="hint">
          The commit changes the entry <code>{feature.id}</code> of{' '}
          <code>
            {report.repository.adrDir}/{FEATURE_GLOSSARY}
          </code>
          . The records do not change. The repository changes only when a person
          publishes the draft.
        </p>
        <div className="feature-form-actions">
          <AddToDraftButton
            primary
            label="Add the correction to the draft"
            disabled={outside.length > 0}
            add={() =>
              correct({
                feature: feature.id,
                label,
                description,
                paths: paths.split('\n'),
                main,
              })
            }
          />
          <Button onClick={onClose}>Cancel</Button>
        </div>
      </form>
    </Card>
  )
}
