import { useEffect, useState } from 'react'
import { shortCommit } from '../format.ts'
import type { DecisionFile, ReportSource } from '../reports.ts'
import { Card } from '../ui/index.ts'

/**
 * The whole file of a decision, as the server reads it from git. The card
 * stays absent while the file loads, and when the server does not serve it.
 */
export function RecordFile({
  source,
  id,
  number,
}: {
  source: ReportSource
  id: string
  number: number
}) {
  // The file read for one decision of one report; another one hides it.
  const key = `${id}:${number}`
  const [read, setRead] = useState<{ key: string; file: DecisionFile }>()
  useEffect(() => {
    let current = true
    source.decisionFile?.(id, number).then(
      file => {
        if (current && file !== null) setRead({ key: `${id}:${number}`, file })
      },
      () => {}
    )
    return () => {
      current = false
    }
  }, [source, id, number])
  if (read === undefined || read.key !== key) return null
  const { file } = read
  return (
    <Card
      title="Record file"
      description={
        <>
          <code>{file.path}</code> at commit{' '}
          <code>{shortCommit(file.commit)}</code>
        </>
      }
    >
      <details className="record-file">
        <summary>Show the whole file</summary>
        <pre>{file.text}</pre>
      </details>
    </Card>
  )
}
