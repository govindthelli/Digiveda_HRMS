import { BadRequestException } from '@nestjs/common';
import {
  assertValidSalaryFormulaExpression,
  evaluateSalaryFormula,
  normalizeSalaryFormulaExpression,
} from './salary-formula.util';

describe('salary-formula.util', () => {
  describe('normalizeSalaryFormulaExpression', () => {
    it('uppercases and collapses whitespace', () => {
      expect(normalizeSalaryFormulaExpression('  basic *  0.12 ')).toBe('BASIC * 0.12');
    });

    it('returns undefined for empty input', () => {
      expect(normalizeSalaryFormulaExpression('   ')).toBeUndefined();
      expect(normalizeSalaryFormulaExpression(null)).toBeUndefined();
    });
  });

  describe('assertValidSalaryFormulaExpression', () => {
    it('rejects expressions with disallowed characters', () => {
      expect(() => assertValidSalaryFormulaExpression('BASIC ; DROP')).toThrow(BadRequestException);
    });
  });

  describe('evaluateSalaryFormula', () => {
    const vars = { BASIC: 20000, HRA: 8000, GROSS: 50000, CTC: 50000 };

    it('evaluates a simple multiplication', () => {
      expect(evaluateSalaryFormula('BASIC * 0.12', vars)).toBeCloseTo(2400);
    });

    it('respects operator precedence', () => {
      expect(evaluateSalaryFormula('BASIC + HRA * 0.5', vars)).toBeCloseTo(24000);
    });

    it('respects parentheses', () => {
      expect(evaluateSalaryFormula('(BASIC + HRA) * 0.5', vars)).toBeCloseTo(14000);
    });

    it('resolves unknown identifiers to zero', () => {
      expect(evaluateSalaryFormula('UNKNOWN + BASIC', vars)).toBeCloseTo(20000);
    });

    it('uses GROSS / CTC bindings', () => {
      expect(evaluateSalaryFormula('CTC * 0.1', vars)).toBeCloseTo(5000);
    });

    it('never divides by zero', () => {
      expect(evaluateSalaryFormula('BASIC / MISSING', vars)).toBe(0);
    });

    it('returns 0 for empty/undefined formula', () => {
      expect(evaluateSalaryFormula(undefined, vars)).toBe(0);
      expect(evaluateSalaryFormula('', vars)).toBe(0);
    });
  });
});
