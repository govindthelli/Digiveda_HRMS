import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { UsersModule } from '../users/users.module';
import { RolesModule } from '../roles/roles.module';
import { CompaniesModule } from '../companies/companies.module';
import { DepartmentsModule } from '../departments/departments.module';
import { DesignationsModule } from '../designations/designations.module';
import { GradesModule } from '../grades/grades.module';
import { LocationsModule } from '../locations/locations.module';
import { DivisionsModule } from '../divisions/divisions.module';
import { OrganizationUnitsModule } from '../organization-units/organization-units.module';
import { EmployeesModule } from '../employees/employees.module';
import { PositionsModule } from '../positions/positions.module';
import { AuditLogsModule } from '../audit-logs/audit-logs.module';

@Module({
  imports: [
    AuthModule,
    UsersModule,
    RolesModule,
    CompaniesModule,
    DepartmentsModule,
    DesignationsModule,
    GradesModule,
    LocationsModule,
    DivisionsModule,
    OrganizationUnitsModule,
    EmployeesModule,
    PositionsModule,
    AuditLogsModule,
  ],
})
export class FoundationDomainModule {}
