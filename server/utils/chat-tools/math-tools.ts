const CONSTANTS = new Map<string, number>([
  ['PI', Math.PI],
  ['E', Math.E]
])

const FUNCTIONS = new Map<string, (...args: number[]) => number>(
  (
    [
      'abs',
      'acos',
      'asin',
      'atan',
      'atan2',
      'cbrt',
      'ceil',
      'cos',
      'exp',
      'floor',
      'hypot',
      'log',
      'log10',
      'log2',
      'max',
      'min',
      'pow',
      'random',
      'round',
      'sign',
      'sin',
      'sqrt',
      'tan',
      'trunc'
    ] as const
  ).map((name) => [name, Math[name]])
)

const TOKEN =
  /\s*(\d+\.?\d*(?:[eE][+-]?\d+)?|\.\d+(?:[eE][+-]?\d+)?|[A-Za-z]\w*|\*\*|[-+*/%^(),.])/y

function tokenize(expression: string): string[] {
  const source = expression.trimEnd()
  const tokens: string[] = []
  TOKEN.lastIndex = 0
  while (TOKEN.lastIndex < source.length) {
    const position = TOKEN.lastIndex
    const match = TOKEN.exec(source)
    if (!match) throw new Error(`Unexpected input at "${source.slice(position).trim()}"`)
    tokens.push(match[1]!)
  }
  return tokens
}

/** Evaluates arithmetic only: numbers, operators, and the listed Math functions and constants. */
function evaluate(expression: string): number {
  const tokens = tokenize(expression)
  let position = 0

  const accept = (...options: string[]) =>
    options.includes(tokens[position]!) ? tokens[position++] : undefined
  const expect = (token: string) => {
    if (!accept(token)) throw new Error(`Expected "${token}" before "${tokens[position] ?? 'end'}"`)
  }

  function sum(): number {
    let value = product()
    for (let op = accept('+', '-'); op; op = accept('+', '-')) {
      const right = product()
      value = op === '+' ? value + right : value - right
    }
    return value
  }

  function product(): number {
    let value = signed()
    for (let op = accept('*', '/', '%'); op; op = accept('*', '/', '%')) {
      const right = signed()
      value = op === '*' ? value * right : op === '/' ? value / right : value % right
    }
    return value
  }

  // A sign applies after the power: -2 ^ 2 is -4.
  function signed(): number {
    if (accept('-')) return -signed()
    if (accept('+')) return signed()
    const base = operand()
    return accept('^', '**') ? base ** signed() : base
  }

  function operand(): number {
    if (accept('(')) {
      const value = sum()
      expect(')')
      return value
    }

    const token = tokens[position++]
    if (token === undefined) throw new Error('Unexpected end of expression')
    if (/^[\d.]*\d/.test(token)) return Number(token)

    let name = token
    if (name === 'Math') {
      expect('.')
      name = tokens[position++] ?? ''
    }
    const constant = CONSTANTS.get(name)
    if (constant !== undefined) return constant
    const fn = FUNCTIONS.get(name)
    if (!fn) throw new Error(`Unsupported name or symbol "${name}"`)

    expect('(')
    const args: number[] = []
    if (!accept(')')) {
      do args.push(sum())
      while (accept(','))
      expect(')')
    }
    return fn(...args)
  }

  const value = sum()
  if (position < tokens.length) throw new Error(`Unexpected "${tokens[position]}"`)
  return value
}

/**
 * Perform a mathematical calculation
 */
export async function performCalculation(args: any): Promise<any> {
  const { expression } = args

  if (!expression) {
    return { error: 'Expression is required' }
  }

  try {
    const result = evaluate(String(expression))

    if (!isFinite(result)) {
      return {
        expression,
        result: result.toString(),
        note: 'Result is not a finite number'
      }
    }

    return {
      expression,
      result
    }
  } catch (error: any) {
    return {
      error: 'Failed to evaluate expression',
      message: error.message
    }
  }
}
