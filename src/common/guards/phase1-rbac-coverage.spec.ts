import * as fs from 'node:fs';
import * as path from 'node:path';
import ts from 'typescript';

const HTTP_DECORATORS = new Set([
  'Get',
  'Post',
  'Put',
  'Patch',
  'Delete',
  'Options',
  'Head',
  'All',
]);

const PHASE1_CONTROLLER_FILES = [
  'modules/multi-entity/multi-entity.controller.ts',
  'modules/performance-reviews/performance-reviews.controller.ts',
  'modules/background-verification/background-verification.controller.ts',
  'modules/candidate-assessments/candidate-assessments.controller.ts',
  'modules/pip/pip.controller.ts',
  'modules/job-applications/job-applications.controller.ts',
  'modules/job-requisitions/job-requisitions.controller.ts',
  'modules/reports/reports.controller.ts',
  'modules/assets/assets.controller.ts',
  'modules/three-sixty-feedback/three-sixty-feedback.controller.ts',
  'modules/courses/courses.controller.ts',
  'modules/skills/skills.controller.ts',
  'modules/recognition/recognition.controller.ts',
  'modules/employee-referrals/employee-referrals.controller.ts',
  'modules/goals/goals.controller.ts',
  'modules/exit-documents/exit-documents.controller.ts',
  'modules/exit-clearances/exit-clearances.controller.ts',
  'modules/exit-interviews/exit-interviews.controller.ts',
  'modules/talent-matrix/talent-matrix.controller.ts',
  'modules/manpower-planning/manpower-planning.controller.ts',
  'modules/predictive-analytics/predictive-analytics.controller.ts',
  'modules/social/social.controller.ts',
  'modules/feedback/feedback.controller.ts',
  'modules/one-on-ones/one-on-ones.controller.ts',
  'modules/dashboards/dashboards.controller.ts',
  'modules/training/training.controller.ts',
  'modules/certifications/certifications.controller.ts',
  'modules/learning-analytics/learning-analytics.controller.ts',
  'modules/learning-paths/learning-paths.controller.ts',
  'modules/mood-wellness/mood-wellness.controller.ts',
  'modules/alumni/alumni.controller.ts',
  'modules/chatbot/chatbot.controller.ts',
  'modules/ai-assistants/ai-assistants.controller.ts',
  'modules/ai-recommendations/ai-recommendations.controller.ts',
  'modules/corporate-cards/corporate-cards.controller.ts',
  'modules/companies/companies.controller.ts',
  'modules/departments/departments.controller.ts',
  'modules/designations/designations.controller.ts',
  'modules/divisions/divisions.controller.ts',
  'modules/helpdesk/helpdesk.controller.ts',
  'modules/ideas/ideas.controller.ts',
  'modules/letters/letters.controller.ts',
  'modules/locations/locations.controller.ts',
  'modules/organization-units/organization-units.controller.ts',
  'modules/policy-management/policy-management.controller.ts',
  'modules/positions/positions.controller.ts',
  'modules/service-catalog/service-catalog.controller.ts',
  'modules/surveys/surveys.controller.ts',
  'modules/salary-structures/salary-legacy.controller.ts',
  'modules/grades/grades.controller.ts',
] as const;

type EndpointGap = {
  file: string;
  methodName: string;
  httpMethod: string;
  route: string;
};

function decoratorsFor(node: ts.Node) {
  return (ts.canHaveDecorators(node) ? ts.getDecorators(node) : []) ?? [];
}

function decoratorName(decorator: ts.Decorator) {
  const expression = decorator.expression;
  if (ts.isCallExpression(expression)) {
    const callee = expression.expression;
    if (ts.isIdentifier(callee)) {
      return callee.text;
    }
    if (ts.isPropertyAccessExpression(callee)) {
      return callee.name.text;
    }
    return null;
  }
  return ts.isIdentifier(expression) ? expression.text : null;
}

function hasDecorator(node: ts.Node, name: string) {
  return decoratorsFor(node).some(decorator => decoratorName(decorator) === name);
}

function getDecorator(node: ts.Node, name: string) {
  return decoratorsFor(node).find(decorator => decoratorName(decorator) === name);
}

function getDecoratorStringArguments(node: ts.Node, name: string) {
  const decorator = getDecorator(node, name);
  if (!decorator) {
    return [];
  }

  const expression = decorator.expression;
  if (!ts.isCallExpression(expression)) {
    return [];
  }

  return expression.arguments
    .map(argument =>
      ts.isStringLiteral(argument) || ts.isNoSubstitutionTemplateLiteral(argument)
        ? argument.text
        : null
    )
    .filter((value): value is string => value !== null);
}

function findRoleCoverageGaps(relativeFile: string): EndpointGap[] {
  const absoluteFile = path.join(process.cwd(), 'src', relativeFile);
  const source = ts.createSourceFile(
    absoluteFile,
    fs.readFileSync(absoluteFile, 'utf8'),
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TS
  );

  const gaps: EndpointGap[] = [];
  source.forEachChild(node => {
    if (!ts.isClassDeclaration(node) || !getDecorator(node, 'Controller')) {
      return;
    }

    const classPublic = hasDecorator(node, 'Public');
    const classRoles = hasDecorator(node, 'Roles');

    for (const member of node.members) {
      if (!ts.isMethodDeclaration(member)) {
        continue;
      }

      const httpDecorator = decoratorsFor(member).find(decorator =>
        HTTP_DECORATORS.has(String(decoratorName(decorator)))
      );
      if (!httpDecorator) {
        continue;
      }

      if (classPublic || hasDecorator(member, 'Public')) {
        continue;
      }

      if (classRoles || hasDecorator(member, 'Roles')) {
        continue;
      }

      const methodName =
        member.name && ts.isIdentifier(member.name) ? member.name.text : member.name.getText();
      gaps.push({
        file: relativeFile,
        methodName,
        httpMethod: String(decoratorName(httpDecorator)),
        route: getDecoratorStringArguments(member, String(decoratorName(httpDecorator)))[0] || '',
      });
    }
  });

  return gaps;
}

describe('Phase 1 RBAC coverage', () => {
  it('requires role metadata on every non-public Phase 1 endpoint', () => {
    const gaps = PHASE1_CONTROLLER_FILES.flatMap(findRoleCoverageGaps);
    expect(gaps).toEqual([]);
  });

  it('locks multi-entity to SUPER_ADMIN while bypassing tenant isolation', () => {
    const file = path.join(process.cwd(), 'src', 'modules/multi-entity/multi-entity.controller.ts');
    const source = ts.createSourceFile(
      file,
      fs.readFileSync(file, 'utf8'),
      ts.ScriptTarget.Latest,
      true,
      ts.ScriptKind.TS
    );

    let controllerClass: ts.ClassDeclaration | undefined;
    source.forEachChild(node => {
      if (ts.isClassDeclaration(node) && getDecorator(node, 'Controller')) {
        controllerClass = node;
      }
    });

    expect(controllerClass).toBeDefined();
    expect(hasDecorator(controllerClass as ts.ClassDeclaration, 'BypassTenantIsolation')).toBe(
      true
    );
    expect(hasDecorator(controllerClass as ts.ClassDeclaration, 'UseGuards')).toBe(true);
    expect(getDecoratorStringArguments(controllerClass as ts.ClassDeclaration, 'Roles')).toEqual([
      'SUPER_ADMIN',
    ]);
  });
});
