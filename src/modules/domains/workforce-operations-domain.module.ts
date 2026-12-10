import { Module } from '@nestjs/common';
import { ShiftsModule } from '../shifts/shifts.module';
import { AttendanceModule } from '../attendance/attendance.module';
import { LateRequestsModule } from '../late-requests/late-requests.module';
import { RegularizationsModule } from '../regularizations/regularizations.module';
import { WfhRequestsModule } from '../wfh-requests/wfh-requests.module';
import { OnDutyModule } from '../on-duty/on-duty.module';
import { ClientLocationsModule } from '../client-locations/client-locations.module';
import { OvertimeModule } from '../overtime/overtime.module';
import { BiometricModule } from '../biometric/biometric.module';
import { AttendancePoliciesModule } from '../attendance-policies/attendance-policies.module';
import { LeavesModule } from '../leaves/leaves.module';
import { HolidaysModule } from '../holidays/holidays.module';
import { CompensatoryOffModule } from '../compensatory-off/compensatory-off.module';
import { SalaryStructuresModule } from '../salary-structures/salary-structures.module';
import { PayrollModule } from '../payroll/payroll.module';
import { TaxDeclarationsModule } from '../tax-declarations/tax-declarations.module';
import { LoansModule } from '../loans/loans.module';
import { ReimbursementsModule } from '../reimbursements/reimbursements.module';
import { AdvancesModule } from '../advances/advances.module';
import { CorporateCardsModule } from '../corporate-cards/corporate-cards.module';
import { ExpensesModule } from '../expenses/expenses.module';
import { AssetsModule } from '../assets/assets.module';
import { PolicyManagementModule } from '../policy-management/policy-management.module';
import { DocumentsModule } from '../documents/documents.module';
import { LettersModule } from '../letters/letters.module';
import { FileUploadModule } from '../file-upload/file-upload.module';
import { HelpdeskModule } from '../helpdesk/helpdesk.module';
import { ServiceCatalogModule } from '../service-catalog/service-catalog.module';
import { BenefitsModule } from '../benefits/benefits.module';
import { CalendarFeedsModule } from '../calendar-feeds/calendar-feeds.module';

@Module({
  imports: [
    ShiftsModule,
    AttendanceModule,
    LateRequestsModule,
    RegularizationsModule,
    WfhRequestsModule,
    OnDutyModule,
    ClientLocationsModule,
    OvertimeModule,
    BiometricModule,
    AttendancePoliciesModule,
    LeavesModule,
    HolidaysModule,
    CompensatoryOffModule,
    SalaryStructuresModule,
    PayrollModule,
    TaxDeclarationsModule,
    LoansModule,
    ReimbursementsModule,
    AdvancesModule,
    CorporateCardsModule,
    ExpensesModule,
    AssetsModule,
    PolicyManagementModule,
    DocumentsModule,
    LettersModule,
    FileUploadModule,
    HelpdeskModule,
    ServiceCatalogModule,
    BenefitsModule,
    CalendarFeedsModule,
  ],
})
export class WorkforceOperationsDomainModule {}
