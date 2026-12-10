import { createRequire } from 'node:module'
import { resolve } from 'node:path'

// Change only the plugins property, preserving comments, unrelated settings and imports.
export function register(source, file) {
  let ts
  try {
    ts = createRequire(resolve(file))('typescript')
  } catch {
    throw Error(
      'Install TypeScript in this project to edit the Payload config safely.',
    )
  }
  const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true)
  if (tree.parseDiagnostics.length)
    throw Error(
      'Cannot parse ' + file + '. Fix the syntax before running init.',
    )
  const configs = []
  function visit(node) {
    if (
      ts.isCallExpression(node) &&
      node.expression.getText(tree) === 'buildConfig' &&
      node.arguments[0] &&
      ts.isObjectLiteralExpression(node.arguments[0])
    )
      configs.push(node.arguments[0])
    ts.forEachChild(node, visit)
  }
  visit(tree)
  if (configs.length !== 1)
    throw Error(
      'Expected one buildConfig({ ... }) in ' +
        file +
        '. Register blockExperiments manually.',
    )
  if (/\bblockExperiments\s*\(/.test(source))
    throw Error(
      'An existing blockExperiments configuration was found. Use doctor instead.',
    )
  if (
    source.includes(
      "import { experiments as blockTests } from './experiments'",
    ) ||
    /import\s*\{\s*experiments\s+as\s+blockTests\s*\}\s*from\s*['"]\.\/experiments['"]/.test(
      source,
    )
  ) {
    if (
      !configs[0].properties.some(
        (p) =>
          p.name &&
          p.name.getText(tree) === 'plugins' &&
          /\bblockTests\b/.test(p.getText(tree)),
      )
    )
      throw Error(
        'Existing registration is incomplete. Check the plugins array.',
      )
    return source
  }
  if (/\bblockTests\b/.test(source))
    throw Error('The name blockTests is already in use in ' + file)
  const props = configs[0].properties
  const matches = props.filter(
    (p) => p.name && p.name.getText(tree).replace(/['"]/g, '') === 'plugins',
  )
  const entry = matches[0]
  if (
    matches.length > 1 ||
    props.some(
      (p, i) =>
        ts.isSpreadAssignment(p) && (!entry || i > props.indexOf(entry)),
    )
  )
    throw Error(
      'Cannot safely modify spread or duplicate plugin settings. Register blockExperiments manually.',
    )
  let result
  if (!entry) {
    const pos = configs[0].getStart(tree) + 1
    result =
      source.slice(0, pos) + '\n  plugins: [blockTests],' + source.slice(pos)
  } else {
    const expression = ts.isShorthandPropertyAssignment(entry)
      ? 'plugins'
      : entry.initializer?.getText(tree)
    if (!expression) throw Error('Unsupported plugins declaration.')
    const replacement =
      'plugins: [...' +
      (/^\w+$/.test(expression) ? expression : '(' + expression + ')') +
      ', blockTests]'
    result =
      source.slice(0, entry.getStart(tree)) +
      replacement +
      source.slice(entry.end)
  }
  const start =
    tree.statements
      .find(
        (s) =>
          !ts.isExpressionStatement(s) || !ts.isStringLiteral(s.expression),
      )
      ?.getStart(tree) ?? 0
  return (
    result.slice(0, start) +
    "import { experiments as blockTests } from './experiments'\n" +
    result.slice(start)
  )
}
