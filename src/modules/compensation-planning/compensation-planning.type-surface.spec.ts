import { readFileSync } from 'fs';
import { join } from 'path';

describe('Compensation planning type surface', () => {
  it('keeps analytics type declarations sourced from the core service', () => {
    const analyticsSource = readFileSync(
      join(__dirname, 'compensation-planning-analytics.service.ts'),
      'utf8'
    );
    const coreSource = readFileSync(
      join(__dirname, 'compensation-planning-core.service.ts'),
      'utf8'
    );

    expect(coreSource).toMatch(/^export type NumericLike =/m);
    expect(coreSource).toMatch(/^export interface CompensationActorContext \{/m);

    expect(analyticsSource).toMatch(/from '\.\/compensation-planning-core\.service';/);
    expect(analyticsSource).not.toMatch(/^type NumericLike =/m);
    expect(analyticsSource).not.toMatch(/^interface RecommendationValueProjection \{/m);
    expect(analyticsSource).not.toMatch(/^export interface CompensationActorContext \{/m);
  });
});
