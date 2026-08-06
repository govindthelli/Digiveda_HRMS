import { BadRequestException } from '@nestjs/common';

const SALARY_FORMULA_ALLOWED_PATTERN =
  /^[A-Z][A-Z0-9_]*(?:\s*[-+*/]\s*(?:\d+(?:\.\d+)?|[A-Z][A-Z0-9_]*|\([A-Z0-9_+\-*/.\s]+\)))*$/;

export function normalizeSalaryFormulaExpression(value?: string | null): string | undefined {
  if (typeof value !== 'string') {
    return undefined;
  }

  const normalized = value.trim().toUpperCase().replace(/\s+/g, ' ');
  return normalized.length > 0 ? normalized : undefined;
}

export function assertValidSalaryFormulaExpression(value?: string | null): string | undefined {
  const normalized = normalizeSalaryFormulaExpression(value);
  if (!normalized) {
    return undefined;
  }

  if (!SALARY_FORMULA_ALLOWED_PATTERN.test(normalized)) {
    throw new BadRequestException(
      'Formula expressions may only contain component codes, numbers, parentheses, and arithmetic operators'
    );
  }

  return normalized;
}

type FormulaToken =
  | { type: 'number'; value: number }
  | { type: 'ident'; value: string }
  | { type: 'op'; value: '+' | '-' | '*' | '/' }
  | { type: 'lparen' }
  | { type: 'rparen' };

function tokenizeSalaryFormula(expression: string): FormulaToken[] {
  const tokens: FormulaToken[] = [];
  let i = 0;
  while (i < expression.length) {
    const ch = expression[i];
    if (ch === ' ' || ch === '\t') {
      i += 1;
      continue;
    }
    if (ch === '(') {
      tokens.push({ type: 'lparen' });
      i += 1;
      continue;
    }
    if (ch === ')') {
      tokens.push({ type: 'rparen' });
      i += 1;
      continue;
    }
    if (ch === '+' || ch === '-' || ch === '*' || ch === '/') {
      tokens.push({ type: 'op', value: ch });
      i += 1;
      continue;
    }
    if (/[0-9.]/.test(ch)) {
      let num = '';
      while (i < expression.length && /[0-9.]/.test(expression[i])) {
        num += expression[i];
        i += 1;
      }
      tokens.push({ type: 'number', value: Number(num) });
      continue;
    }
    if (/[A-Z]/.test(ch)) {
      let ident = '';
      while (i < expression.length && /[A-Z0-9_]/.test(expression[i])) {
        ident += expression[i];
        i += 1;
      }
      tokens.push({ type: 'ident', value: ident });
      continue;
    }
    throw new BadRequestException(`Invalid character in salary formula: "${ch}"`);
  }
  return tokens;
}

/**
 * Safely evaluate a validated salary formula (e.g. "BASIC * 0.12" or "(BASIC + HRA) * 0.5").
 * No eval: a recursive-descent parser over the restricted grammar. Identifiers resolve from
 * `variables` (component code -> amount); unknown identifiers resolve to 0. Returns 0 on any
 * malformed input so a single bad formula never breaks the whole breakdown.
 */
export function evaluateSalaryFormula(
  expression: string | null | undefined,
  variables: Record<string, number>
): number {
  const normalized = normalizeSalaryFormulaExpression(expression);
  if (!normalized) {
    return 0;
  }

  let tokens: FormulaToken[];
  try {
    tokens = tokenizeSalaryFormula(normalized);
  } catch {
    return 0;
  }

  let pos = 0;
  const peek = () => tokens[pos];

  // expr := term (('+' | '-') term)*
  // term := factor (('*' | '/') factor)*
  // factor := number | ident | '(' expr ')' | ('-' | '+') factor
  const parseExpr = (): number => {
    let value = parseTerm();
    let token = peek();
    while (token && token.type === 'op' && (token.value === '+' || token.value === '-')) {
      pos += 1;
      const rhs = parseTerm();
      value = token.value === '+' ? value + rhs : value - rhs;
      token = peek();
    }
    return value;
  };

  const parseTerm = (): number => {
    let value = parseFactor();
    let token = peek();
    while (token && token.type === 'op' && (token.value === '*' || token.value === '/')) {
      pos += 1;
      const rhs = parseFactor();
      value = token.value === '*' ? value * rhs : rhs === 0 ? 0 : value / rhs;
      token = peek();
    }
    return value;
  };

  const parseFactor = (): number => {
    const token = peek();
    if (!token) {
      return 0;
    }
    if (token.type === 'op' && (token.value === '-' || token.value === '+')) {
      pos += 1;
      const factor = parseFactor();
      return token.value === '-' ? -factor : factor;
    }
    if (token.type === 'number') {
      pos += 1;
      return token.value;
    }
    if (token.type === 'ident') {
      pos += 1;
      return Number(variables[token.value] ?? 0);
    }
    if (token.type === 'lparen') {
      pos += 1;
      const value = parseExpr();
      if (peek()?.type === 'rparen') {
        pos += 1;
      }
      return value;
    }
    return 0;
  };

  try {
    const result = parseExpr();
    return Number.isFinite(result) ? result : 0;
  } catch {
    return 0;
  }
}
