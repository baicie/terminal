#!/usr/bin/env node
/**
 * Render and check the canonical readiness matrix.
 *
 * ## Why the data is JSON and the table is generated
 *
 * The readiness matrix in this repository has been a Markdown file edited in place, and its
 * sections drifted: the verdict at the top said PASS while a table further down still said
 * NOT_RUN for the same requirement, and an old renderer defect stayed in the "remaining
 * risks" list after it was fixed. A reader could not tell which paragraph was current.
 *
 * Task 41.2 asks for one machine-readable record with the Markdown derived from it. That is
 * the whole design: `readiness-matrix.json` is authoritative, this script renders the table,
 * and `--check` fails when the committed Markdown no longer matches — so a hand edit that
 * disagrees with the data is caught rather than merged.
 *
 * ## What this deliberately is not
 *
 * Not a project-management system. It has one file, one renderer and one check. The
 * temptation with a "canonical matrix" is to grow fields until updating it costs more than
 * reading it, and then nobody updates it and the drift comes back.
 *
 * Usage:
 *   node scripts/render-readiness-matrix.mjs            # print the table
 *   node scripts/render-readiness-matrix.mjs --write    # rewrite the generated block
 *   node scripts/render-readiness-matrix.mjs --check     # fail if the block is stale
 */
import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'

const ROOT = path.resolve(import.meta.dirname, '..')
const DATA = path.join(ROOT, 'docs/design/terminal-next/readiness-matrix.json')
const MARKDOWN = path.join(
  ROOT,
  'docs/design/terminal-next/55-rc-readiness-matrix.md',
)

/** The markers the generated block lives between. */
const BEGIN =
  '<!-- BEGIN GENERATED READINESS TABLE (scripts/render-readiness-matrix.mjs) -->'
const END = '<!-- END GENERATED READINESS TABLE -->'

/** The admission levels, weakest first. A requirement lists the levels it is required for. */
export const LEVELS = [
  'INTERNAL_QA',
  'INTERNAL_RC',
  'CORE_DAILY_DRIVER',
  'SIGNED_PUBLIC_RELEASE',
]

/**
 * The public names of the admission levels.
 *
 * The JSON used the shorter names in the first version of this matrix. Keeping the short
 * keys would silently rename `INTERNAL_RC_READY` to `INTERNAL_RC` in the delivered report,
 * which is exactly the "rename the level until it sounds greener" move the task forbids.
 * The keys stay for data compatibility; every rendered label is the original public name.
 */
export const LEVEL_LABELS = {
  INTERNAL_QA: 'INTERNAL_QA_READY',
  INTERNAL_RC: 'INTERNAL_RC_READY',
  CORE_DAILY_DRIVER: 'CORE_DAILY_DRIVER_READY',
  SIGNED_PUBLIC_RELEASE: 'SIGNED_PUBLIC_RELEASE_READY',
}

/** Validate the shape, so a typo in the JSON is a failed gate rather than a blank cell. */
export function validate(matrix) {
  const problems = []
  if (matrix === null || typeof matrix !== 'object')
    return ['the matrix is not an object']
  if (!Number.isInteger(matrix.schemaVersion))
    problems.push('schemaVersion must be an integer')
  if (!Array.isArray(matrix.requirements) || matrix.requirements.length === 0) {
    return [...problems, 'requirements must be a non-empty array']
  }
  const seen = new Set()
  for (const [index, req] of matrix.requirements.entries()) {
    const where = `requirements[${index}]`
    if (typeof req.id !== 'string' || req.id === '')
      problems.push(`${where}.id is missing`)
    else if (seen.has(req.id))
      problems.push(`${where}.id ${req.id} appears twice`)
    else seen.add(req.id)
    if (!Array.isArray(req.requiredFor) || req.requiredFor.length === 0) {
      problems.push(`${where}.requiredFor must name at least one level`)
    } else {
      for (const level of req.requiredFor) {
        if (!LEVELS.includes(level))
          problems.push(`${where}.requiredFor has unknown level ${level}`)
      }
    }
    /*
     * ## `implementationStatus` and `verdict` are different questions
     *
     * The task book's central rule is that IMPLEMENTED is not ACCEPTED. The two columns
     * exist so a reader can see "the code is there, nobody has driven it on Windows" as a
     * single row instead of asking which document is current.
     */
    for (const field of ['implementationStatus', 'verdict', 'evidenceLevel']) {
      if (typeof req[field] !== 'string' || req[field] === '')
        problems.push(`${where}.${field} is missing`)
    }
    if (!Array.isArray(req.blockers))
      problems.push(`${where}.blockers must be an array`)
    if (req.verdict !== 'PASS' && req.blockers.length === 0) {
      problems.push(
        `${where} is ${req.verdict} with no blocker, which does not say why`,
      )
    }
    if (req.verdict === 'PASS' && req.blockers.length > 0) {
      problems.push(`${where} is PASS but still lists blockers`)
    }
  }
  return problems
}

/** One requirement's admission level: the strongest level it is required for and fails. */
export function admissionLevel(matrix) {
  const failing = matrix.requirements.filter(req => req.verdict !== 'PASS')
  const result = {}
  for (const level of LEVELS) {
    const blocking = failing.filter(req => req.requiredFor.includes(level))
    result[level] = blocking.length === 0 ? 'READY' : 'NOT_READY'
    result[`${level}_blockers`] = blocking.map(req => req.id)
  }
  return result
}

/** The generated Markdown block, markers included. */
export function render(matrix) {
  const levels = admissionLevel(matrix)
  const lines = [BEGIN, '']
  lines.push(
    '> 本表由 `docs/design/terminal-next/readiness-matrix.json` 生成，不要手改。',
  )
  lines.push(
    '> `实现` 说的是源码里有什么，`判定` 说的是真机上观察到什么 —— 两列分开，',
  )
  lines.push('> 因为把前者读成后者正是 IMPLEMENTED 被当成 ACCEPTED 的方式。')
  lines.push('')
  lines.push(
    '| 编号 | 优先级 | 需要它的准入级 | 实现 | 证据等级 | 判定 | 说明 |',
  )
  lines.push('| --- | --- | --- | --- | --- | --- | --- |')
  for (const req of matrix.requirements) {
    const cell = value => String(value).replace(/\|/g, '\\|')
    lines.push(
      `| \`${req.id}\` | ${req.priority} | ${req.requiredFor.join('<br>')} | ` +
        `${req.implementationStatus} | ${cell(req.evidenceLevel)} | **${req.verdict}** | ${cell(req.summary)} |`,
    )
  }
  lines.push('')
  lines.push('**准入级**')
  lines.push('')
  lines.push('| 等级 | 结论 | 未通过项 |')
  lines.push('| --- | --- | --- |')
  for (const level of LEVELS) {
    const blockers = levels[`${level}_blockers`]
    lines.push(
      `| ${LEVEL_LABELS[level] ?? level} | **${levels[level]}** | ${blockers.length === 0 ? '—' : blockers.map(b => `\`${b}\``).join(', ')} |`,
    )
  }
  lines.push('')
  lines.push(END)
  return lines.join('\n')
}

/** The block currently in the Markdown file, or `null` when the markers are absent. */
export function extractBlock(markdown) {
  const begin = markdown.indexOf(BEGIN)
  const end = markdown.indexOf(END)
  if (begin < 0 || end < 0 || end < begin) return null
  return markdown.slice(begin, end + END.length)
}

function main() {
  const matrix = JSON.parse(readFileSync(DATA, 'utf8'))
  const problems = validate(matrix)
  if (problems.length > 0) {
    console.error('readiness matrix is invalid:')
    for (const problem of problems) console.error(`- ${problem}`)
    process.exitCode = 1
    return
  }

  const block = render(matrix)
  if (process.argv.includes('--check')) {
    const markdown = readFileSync(MARKDOWN, 'utf8')
    const existing = extractBlock(markdown)
    if (existing === null) {
      console.error(
        `the generated block is missing from ${path.relative(ROOT, MARKDOWN)}; ` +
          'run without --check to write it',
      )
      process.exitCode = 1
      return
    }
    if (existing !== block) {
      console.error(
        'the readiness table in the Markdown does not match the JSON data.\n' +
          'Edit readiness-matrix.json, then run `node scripts/render-readiness-matrix.mjs --write`.',
      )
      process.exitCode = 1
      return
    }
    console.log('readiness matrix: the generated table matches the data')
    return
  }

  if (process.argv.includes('--write')) {
    const markdown = readFileSync(MARKDOWN, 'utf8')
    const existing = extractBlock(markdown)
    const next =
      existing === null
        ? `${markdown.trimEnd()}\n\n${block}\n`
        : markdown.replace(existing, block)
    writeFileSync(MARKDOWN, next)
    console.log(
      existing === null
        ? `appended the generated table to ${path.relative(ROOT, MARKDOWN)}`
        : `rewrote the generated table in ${path.relative(ROOT, MARKDOWN)}`,
    )
    return
  }

  process.stdout.write(`${block}\n`)
}

if (process.argv[1]?.endsWith('render-readiness-matrix.mjs')) main()
