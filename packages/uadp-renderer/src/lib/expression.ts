/**
 * Safe expression evaluator for UADP conditional fields and rules.
 *
 * Supports:
 *   - Field access: $.field, $.nested.field
 *   - Comparisons: ==, !=, >, <, >=, <=
 *   - Logical: &&, ||
 *   - Null checks: != null, == null
 *   - Contains: $.tags contains 'urgent'
 *   - String literals: 'value', "value"
 *   - Numeric literals: 42, 3.14
 *   - Boolean literals: true, false
 *
 * NO function calls, NO code execution — purely declarative.
 */

// ---------------------------------------------------------------------------
// JSONPath resolver — resolves $.field.path from data objects
// ---------------------------------------------------------------------------

export function resolveJsonPath(data: Record<string, unknown>, path: string): unknown {
  // Strip leading $. if present
  const cleaned = path.startsWith('$.') ? path.slice(2) : path;
  const parts = cleaned.split('.');
  let current: unknown = data;

  for (const part of parts) {
    if (current === null || current === undefined) return undefined;
    if (typeof current !== 'object') return undefined;
    current = (current as Record<string, unknown>)[part];
  }

  return current;
}

// ---------------------------------------------------------------------------
// Tokenizer
// ---------------------------------------------------------------------------

type TokenType =
  | 'path'      // $.field.name
  | 'string'    // 'value' or "value"
  | 'number'    // 42, 3.14
  | 'boolean'   // true, false
  | 'null'      // null
  | 'op'        // ==, !=, >, <, >=, <=
  | 'logic'     // &&, ||
  | 'keyword'   // contains
  | 'paren';    // (, )

interface Token {
  type: TokenType;
  value: string;
}

function tokenize(expr: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;

  while (i < expr.length) {
    // Skip whitespace
    if (/\s/.test(expr[i])) { i++; continue; }

    // Parentheses
    if (expr[i] === '(' || expr[i] === ')') {
      tokens.push({ type: 'paren', value: expr[i] });
      i++;
      continue;
    }

    // JSONPath: $.something
    if (expr[i] === '$' && expr[i + 1] === '.') {
      let path = '';
      while (i < expr.length && /[\w.$]/.test(expr[i])) {
        path += expr[i];
        i++;
      }
      tokens.push({ type: 'path', value: path });
      continue;
    }

    // String literal
    if (expr[i] === "'" || expr[i] === '"') {
      const quote = expr[i];
      i++;
      let str = '';
      while (i < expr.length && expr[i] !== quote) {
        str += expr[i];
        i++;
      }
      i++; // skip closing quote
      tokens.push({ type: 'string', value: str });
      continue;
    }

    // Logical operators
    if (expr[i] === '&' && expr[i + 1] === '&') {
      tokens.push({ type: 'logic', value: '&&' });
      i += 2;
      continue;
    }
    if (expr[i] === '|' && expr[i + 1] === '|') {
      tokens.push({ type: 'logic', value: '||' });
      i += 2;
      continue;
    }

    // Comparison operators (must check 2-char before 1-char)
    if (expr[i] === '!' && expr[i + 1] === '=') {
      tokens.push({ type: 'op', value: '!=' });
      i += 2;
      continue;
    }
    if (expr[i] === '=' && expr[i + 1] === '=') {
      tokens.push({ type: 'op', value: '==' });
      i += 2;
      continue;
    }
    if (expr[i] === '>' && expr[i + 1] === '=') {
      tokens.push({ type: 'op', value: '>=' });
      i += 2;
      continue;
    }
    if (expr[i] === '<' && expr[i + 1] === '=') {
      tokens.push({ type: 'op', value: '<=' });
      i += 2;
      continue;
    }
    if (expr[i] === '>') {
      tokens.push({ type: 'op', value: '>' });
      i++;
      continue;
    }
    if (expr[i] === '<') {
      tokens.push({ type: 'op', value: '<' });
      i++;
      continue;
    }

    // Number
    if (/[\d]/.test(expr[i]) || (expr[i] === '-' && i + 1 < expr.length && /\d/.test(expr[i + 1]))) {
      let num = '';
      if (expr[i] === '-') { num += '-'; i++; }
      while (i < expr.length && /[\d.]/.test(expr[i])) {
        num += expr[i];
        i++;
      }
      tokens.push({ type: 'number', value: num });
      continue;
    }

    // Keywords and booleans
    if (/[a-zA-Z_]/.test(expr[i])) {
      let word = '';
      while (i < expr.length && /[a-zA-Z_]/.test(expr[i])) {
        word += expr[i];
        i++;
      }
      if (word === 'true' || word === 'false') {
        tokens.push({ type: 'boolean', value: word });
      } else if (word === 'null') {
        tokens.push({ type: 'null', value: word });
      } else if (word === 'contains') {
        tokens.push({ type: 'keyword', value: word });
      } else {
        // Unknown keyword, treat as string
        tokens.push({ type: 'string', value: word });
      }
      continue;
    }

    // Skip unknown characters
    i++;
  }

  return tokens;
}

// ---------------------------------------------------------------------------
// Evaluator — recursive descent parser
// ---------------------------------------------------------------------------

function resolveValue(token: Token, data: Record<string, unknown>, context?: Record<string, unknown>): unknown {
  switch (token.type) {
    case 'path': {
      const path = token.value;
      // Support context.* references
      if (path.startsWith('context.') && context) {
        return resolveJsonPath(context, path.replace('context.', '$.'));
      }
      return resolveJsonPath(data, path);
    }
    case 'string': return token.value;
    case 'number': return parseFloat(token.value);
    case 'boolean': return token.value === 'true';
    case 'null': return null;
    default: return undefined;
  }
}

function evalComparison(
  left: unknown,
  op: string,
  right: unknown,
): boolean {
  switch (op) {
    case '==': return left === right;
    case '!=': return left !== right;
    case '>': return typeof left === 'number' && typeof right === 'number' && left > right;
    case '<': return typeof left === 'number' && typeof right === 'number' && left < right;
    case '>=': return typeof left === 'number' && typeof right === 'number' && left >= right;
    case '<=': return typeof left === 'number' && typeof right === 'number' && left <= right;
    default: return false;
  }
}

interface EvalContext {
  data: Record<string, unknown>;
  context?: Record<string, unknown>;
}

function evalTokens(tokens: Token[], ctx: EvalContext): boolean {
  let pos = 0;

  function peek(): Token | undefined { return tokens[pos]; }
  function advance(): Token { return tokens[pos++]; }

  function evalAtom(): boolean {
    const tok = peek();
    if (!tok) return false;

    // Parenthesized expression
    if (tok.type === 'paren' && tok.value === '(') {
      advance(); // skip (
      const result = evalOr();
      if (peek()?.type === 'paren' && peek()?.value === ')') advance(); // skip )
      return result;
    }

    // Must be a value token — look ahead for operator
    const leftToken = advance();
    const left = resolveValue(leftToken, ctx.data, ctx.context);

    const opToken = peek();
    if (!opToken) return !!left;

    // "contains" keyword
    if (opToken.type === 'keyword' && opToken.value === 'contains') {
      advance(); // skip 'contains'
      const rightToken = advance();
      const right = resolveValue(rightToken, ctx.data, ctx.context);
      if (Array.isArray(left)) return left.includes(right);
      if (typeof left === 'string' && typeof right === 'string') return left.includes(right);
      return false;
    }

    // Comparison operator
    if (opToken.type === 'op') {
      advance(); // skip op
      const rightToken = advance();
      const right = resolveValue(rightToken, ctx.data, ctx.context);
      return evalComparison(left, opToken.value, right);
    }

    // No operator — truthy check
    return !!left;
  }

  function evalAnd(): boolean {
    let result = evalAtom();
    while (peek()?.type === 'logic' && peek()?.value === '&&') {
      advance(); // skip &&
      const right = evalAtom();
      result = result && right;
    }
    return result;
  }

  function evalOr(): boolean {
    let result = evalAnd();
    while (peek()?.type === 'logic' && peek()?.value === '||') {
      advance(); // skip ||
      const right = evalAnd();
      result = result || right;
    }
    return result;
  }

  return evalOr();
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Evaluate a UADP expression against a data item.
 *
 * @example
 * evaluateExpression("$.direction == 'out' && $.amount.value > 500", item)
 * evaluateExpression("$.tags contains 'urgent'", item)
 * evaluateExpression("$.ext.pkobp.blik_reference != null", item)
 */
export function evaluateExpression(
  expression: string,
  data: Record<string, unknown>,
  context?: Record<string, unknown>,
): boolean {
  try {
    const tokens = tokenize(expression);
    if (tokens.length === 0) return true; // empty expression = always show
    return evalTokens(tokens, { data, context });
  } catch {
    // If expression parsing fails, default to showing the field
    return true;
  }
}

// ---------------------------------------------------------------------------
// Format pipe helpers — resolve "$.field | pipe" syntax
// ---------------------------------------------------------------------------

export interface ResolvedFieldRef {
  path: string;
  pipe?: string;
}

/**
 * Parse a field reference like "$.price | money" into path + pipe.
 */
export function parseFieldRef(ref: string): ResolvedFieldRef {
  const parts = ref.split('|').map((s) => s.trim());
  return {
    path: parts[0],
    pipe: parts[1],
  };
}
