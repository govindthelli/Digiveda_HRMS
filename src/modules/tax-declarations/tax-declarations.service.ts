import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ConflictException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../../common/prisma';
import { CreateTaxDeclarationDto, UpdateTaxDeclarationDto } from './dto';
import { DeclarationStatus } from '@prisma/client';
import { randomUUID } from 'crypto';

type TaxProofStatus = 'SUBMITTED' | 'APPROVED' | 'REJECTED';

type TaxProofDocument = {
  id: string;
  proofType: string;
  title?: string;
  documentUrl: string;
  remarks?: string;
  status: TaxProofStatus;
  comments?: string;
  deadline?: string;
  submittedAt: string;
  submittedById?: string;
  verifiedAt?: string;
  verifiedById?: string;
};

@Injectable()
export class TaxDeclarationsService {
  constructor(
    private prisma: PrismaService,
    private readonly configService: ConfigService
  ) {}

  private getOldRegimeStandardDeduction() {
    const configured = Number(this.configService.get<string>('TAX_STANDARD_DEDUCTION_OLD_REGIME'));
    return Number.isFinite(configured) && configured >= 0 ? configured : 50000;
  }

  private getNewRegimeStandardDeduction() {
    const configured = Number(this.configService.get<string>('TAX_STANDARD_DEDUCTION_NEW_REGIME'));
    return Number.isFinite(configured) && configured >= 0 ? configured : 75000;
  }

  /**
   * Approximate annual basic salary used for HRA exemption when per-component basic is not
   * loaded here. Defaults to 40% of annual gross (the common Indian CTC convention also used by
   * the F&F gratuity calc), overridable via TAX_BASIC_PERCENT_OF_GROSS.
   */
  private getBasicPercentOfGross() {
    const configured = Number(this.configService.get<string>('TAX_BASIC_PERCENT_OF_GROSS'));
    return Number.isFinite(configured) && configured > 0 && configured <= 1 ? configured : 0.4;
  }

  /**
   * Section 87A rebate. New regime (FY 2023-24+): taxable income ≤ ₹7,00,000 → rebate up to
   * ₹25,000. Old regime: taxable income ≤ ₹5,00,000 → rebate up to ₹12,500. Thresholds/limits are
   * config-overridable. The rebate is applied to base tax BEFORE cess (handled in calculateTax).
   */
  private getSection87ARebate(
    taxableIncome: number,
    baseTax: number,
    isNewRegime: boolean
  ): number {
    const limitKey = isNewRegime ? 'TAX_87A_REBATE_LIMIT_NEW' : 'TAX_87A_REBATE_LIMIT_OLD';
    const thresholdKey = isNewRegime
      ? 'TAX_87A_INCOME_THRESHOLD_NEW'
      : 'TAX_87A_INCOME_THRESHOLD_OLD';
    const rebateLimitRaw = Number(this.configService.get<string>(limitKey));
    const thresholdRaw = Number(this.configService.get<string>(thresholdKey));
    const rebateLimit =
      Number.isFinite(rebateLimitRaw) && rebateLimitRaw >= 0
        ? rebateLimitRaw
        : isNewRegime
          ? 25000
          : 12500;
    const incomeThreshold =
      Number.isFinite(thresholdRaw) && thresholdRaw >= 0
        ? thresholdRaw
        : isNewRegime
          ? 700000
          : 500000;

    if (taxableIncome > incomeThreshold) {
      return 0;
    }
    return Math.min(baseTax, rebateLimit);
  }

  async create(dto: CreateTaxDeclarationDto) {
    // Check for existing declaration for same year
    const existing = await this.prisma.taxDeclaration.findFirst({
      where: {
        employeeId: dto.employeeId,
        financialYear: dto.financialYear,
      },
    });

    if (existing) {
      throw new ConflictException(`Declaration for FY ${dto.financialYear} already exists`);
    }

    return this.prisma.taxDeclaration.create({
      data: {
        employeeId: dto.employeeId,
        financialYear: dto.financialYear,
        isNewRegime: dto.isNewRegime ?? false,
        section80C_PPF: dto.section80C_PPF ?? 0,
        section80C_ELSS: dto.section80C_ELSS ?? 0,
        section80C_LIC: dto.section80C_LIC ?? 0,
        section80C_HomeLoan: dto.section80C_HomeLoan ?? 0,
        section80C_TuitionFee: dto.section80C_TuitionFee ?? 0,
        section80C_NSC: dto.section80C_NSC ?? 0,
        section80C_Other: dto.section80C_Other ?? 0,
        section80D_Self: dto.section80D_Self ?? 0,
        section80D_Parents: dto.section80D_Parents ?? 0,
        section80D_Preventive: dto.section80D_Preventive ?? 0,
        section80E_Education: dto.section80E_Education ?? 0,
        section80G_Donations: dto.section80G_Donations ?? 0,
        section80TTA_Savings: dto.section80TTA_Savings ?? 0,
        section80EE_HomeLoanInterest: dto.section80EE_HomeLoanInterest ?? 0,
        section80EEA_HomeLoanInterest: dto.section80EEA_HomeLoanInterest ?? 0,
        otherDeductions: dto.otherDeductions ?? 0,
        hraRentPaid: dto.hraRentPaid ?? 0,
        hraMetroCity: dto.hraMetroCity ?? true,
        hraLandlordPAN: dto.hraLandlordPAN,
        homeLoanInterest: dto.homeLoanInterest ?? 0,
        homeLoanLenderName: dto.homeLoanLenderName,
        homeLoanLenderPAN: dto.homeLoanLenderPAN,
        section80CCD_NPS: dto.section80CCD_NPS ?? 0,
        prevEmployerIncome: dto.prevEmployerIncome ?? 0,
        prevEmployerTDS: dto.prevEmployerTDS ?? 0,
        otherIncomeSources: dto.otherIncomeSources ?? 0,
        status: DeclarationStatus.DRAFT,
      },
    });
  }

  async findByEmployee(employeeId: string, financialYear?: string) {
    return this.prisma.taxDeclaration.findMany({
      where: {
        employeeId,
        ...(financialYear && { financialYear }),
      },
      orderBy: { financialYear: 'desc' },
    });
  }

  async findById(id: string) {
    const declaration = await this.prisma.taxDeclaration.findUnique({
      where: { id },
      include: {
        employee: {
          select: { firstName: true, lastName: true, employeeCode: true },
        },
      },
    });

    if (!declaration) {
      throw new NotFoundException('Tax declaration not found');
    }

    return declaration;
  }

  async findCurrentDeclaration(employeeId: string) {
    const currentFY = this.getCurrentFinancialYear();

    return this.prisma.taxDeclaration.findFirst({
      where: {
        employeeId,
        financialYear: currentFY,
      },
    });
  }

  async update(id: string, dto: UpdateTaxDeclarationDto) {
    const declaration = await this.findById(id);

    if (declaration.status === DeclarationStatus.VERIFIED) {
      throw new BadRequestException('Verified declarations cannot be modified');
    }

    return this.prisma.taxDeclaration.update({
      where: { id },
      data: {
        ...(dto.isNewRegime !== undefined && { isNewRegime: dto.isNewRegime }),
        ...(dto.section80C_PPF !== undefined && { section80C_PPF: dto.section80C_PPF }),
        ...(dto.section80C_ELSS !== undefined && { section80C_ELSS: dto.section80C_ELSS }),
        ...(dto.section80C_LIC !== undefined && { section80C_LIC: dto.section80C_LIC }),
        ...(dto.section80C_HomeLoan !== undefined && {
          section80C_HomeLoan: dto.section80C_HomeLoan,
        }),
        ...(dto.section80C_TuitionFee !== undefined && {
          section80C_TuitionFee: dto.section80C_TuitionFee,
        }),
        ...(dto.section80C_NSC !== undefined && { section80C_NSC: dto.section80C_NSC }),
        ...(dto.section80C_Other !== undefined && { section80C_Other: dto.section80C_Other }),
        ...(dto.section80D_Self !== undefined && { section80D_Self: dto.section80D_Self }),
        ...(dto.section80D_Parents !== undefined && { section80D_Parents: dto.section80D_Parents }),
        ...(dto.section80D_Preventive !== undefined && {
          section80D_Preventive: dto.section80D_Preventive,
        }),
        ...(dto.section80E_Education !== undefined && {
          section80E_Education: dto.section80E_Education,
        }),
        ...(dto.section80G_Donations !== undefined && {
          section80G_Donations: dto.section80G_Donations,
        }),
        ...(dto.section80TTA_Savings !== undefined && {
          section80TTA_Savings: dto.section80TTA_Savings,
        }),
        ...(dto.section80EE_HomeLoanInterest !== undefined && {
          section80EE_HomeLoanInterest: dto.section80EE_HomeLoanInterest,
        }),
        ...(dto.section80EEA_HomeLoanInterest !== undefined && {
          section80EEA_HomeLoanInterest: dto.section80EEA_HomeLoanInterest,
        }),
        ...(dto.otherDeductions !== undefined && { otherDeductions: dto.otherDeductions }),
        ...(dto.hraRentPaid !== undefined && { hraRentPaid: dto.hraRentPaid }),
        ...(dto.hraMetroCity !== undefined && { hraMetroCity: dto.hraMetroCity }),
        ...(dto.hraLandlordPAN !== undefined && { hraLandlordPAN: dto.hraLandlordPAN }),
        ...(dto.homeLoanInterest !== undefined && { homeLoanInterest: dto.homeLoanInterest }),
        ...(dto.homeLoanLenderName !== undefined && { homeLoanLenderName: dto.homeLoanLenderName }),
        ...(dto.homeLoanLenderPAN !== undefined && { homeLoanLenderPAN: dto.homeLoanLenderPAN }),
        ...(dto.section80CCD_NPS !== undefined && { section80CCD_NPS: dto.section80CCD_NPS }),
        ...(dto.prevEmployerIncome !== undefined && { prevEmployerIncome: dto.prevEmployerIncome }),
        ...(dto.prevEmployerTDS !== undefined && { prevEmployerTDS: dto.prevEmployerTDS }),
        ...(dto.otherIncomeSources !== undefined && { otherIncomeSources: dto.otherIncomeSources }),
        ...(dto.verificationComments !== undefined && {
          verificationComments: dto.verificationComments,
        }),
      },
    });
  }

  async submit(id: string) {
    const declaration = await this.findById(id);

    if (declaration.status !== DeclarationStatus.DRAFT) {
      throw new BadRequestException('Only draft declarations can be submitted');
    }

    return this.prisma.taxDeclaration.update({
      where: { id },
      data: {
        status: DeclarationStatus.SUBMITTED,
      },
    });
  }

  async verify(id: string, verifierId: string, approved: boolean, comments?: string) {
    const declaration = await this.findById(id);

    if (declaration.status !== DeclarationStatus.SUBMITTED) {
      throw new BadRequestException('Only submitted declarations can be verified');
    }

    return this.prisma.taxDeclaration.update({
      where: { id },
      data: {
        status: approved ? DeclarationStatus.VERIFIED : DeclarationStatus.REJECTED,
        verifiedById: verifierId,
        verifiedAt: new Date(),
        verificationComments: comments,
      },
    });
  }

  async calculateTaxLiability(
    employeeId: string,
    financialYear?: string,
    regimeOverride?: boolean
  ) {
    const fy = financialYear ?? this.getCurrentFinancialYear();

    const declaration = await this.prisma.taxDeclaration.findFirst({
      where: { employeeId, financialYear: fy },
    });

    const salary = await this.prisma.employeeSalary.findFirst({
      where: { employeeId, isCurrent: true },
    });

    if (!salary) {
      return this.buildEmptyTaxLiability(fy, regimeOverride ?? declaration?.isNewRegime ?? false);
    }

    const numeric = (value: unknown) => {
      const parsed = Number(value ?? 0);
      return Number.isFinite(parsed) ? parsed : 0;
    };

    const previousEmployerIncome = numeric(declaration?.prevEmployerIncome);
    const otherIncomeSources = numeric(declaration?.otherIncomeSources);
    const annualGross = Number(salary.annualCTC) + previousEmployerIncome + otherIncomeSources;
    const isNewRegime = regimeOverride ?? declaration?.isNewRegime ?? false;

    let totalExemptions = 0;
    const oldRegimeStandardDeduction = this.getOldRegimeStandardDeduction();
    const newRegimeStandardDeduction = this.getNewRegimeStandardDeduction();

    if (!isNewRegime && declaration) {
      // Standard deduction
      totalExemptions += oldRegimeStandardDeduction;

      // HRA exemption (Section 10(13A)). Without per-component HRA-received loaded here, the
      // exemption is bounded by the two computable statutory limits: (annual rent − 10% of basic)
      // and the metro/non-metro percentage of basic. Only applies when rent is actually declared.
      const annualRentPaid = numeric(declaration.hraRentPaid);
      if (annualRentPaid > 0) {
        const annualBasic = annualGross * this.getBasicPercentOfGross();
        const rentOverTenPercentBasic = annualRentPaid - 0.1 * annualBasic;
        const metroFactor = declaration.hraMetroCity ? 0.5 : 0.4;
        const percentOfBasic = metroFactor * annualBasic;
        const hraExemption = Math.max(0, Math.min(rentOverTenPercentBasic, percentOfBasic));
        totalExemptions += hraExemption;
      }

      // 80C (max 1.5L)
      const total80C = Math.min(
        150000,
        numeric(declaration.section80C_PPF) +
          numeric(declaration.section80C_ELSS) +
          numeric(declaration.section80C_LIC) +
          numeric(declaration.section80C_HomeLoan) +
          numeric(declaration.section80C_TuitionFee) +
          numeric(declaration.section80C_NSC) +
          numeric(declaration.section80C_Other)
      );
      totalExemptions += total80C;

      // 80D (max 75000 for self + parents)
      const total80D = Math.min(
        75000,
        Math.min(25000, numeric(declaration.section80D_Self)) +
          Math.min(50000, numeric(declaration.section80D_Parents)) +
          Math.min(5000, numeric(declaration.section80D_Preventive))
      );
      totalExemptions += total80D;

      // Home loan interest (Section 24)
      totalExemptions += Math.min(200000, numeric(declaration.homeLoanInterest));

      // Other sections
      totalExemptions += numeric(declaration.section80E_Education);
      totalExemptions += numeric(declaration.section80G_Donations);
      totalExemptions += Math.min(10000, numeric(declaration.section80TTA_Savings));
      totalExemptions += Math.min(50000, numeric(declaration.section80CCD_NPS));
      totalExemptions += Math.min(50000, numeric(declaration.section80EE_HomeLoanInterest));
      totalExemptions += Math.min(150000, numeric(declaration.section80EEA_HomeLoanInterest));
      totalExemptions += numeric(declaration.otherDeductions);
    } else {
      // New regime - only standard deduction
      totalExemptions = newRegimeStandardDeduction;
    }

    const taxableIncome = Math.max(0, annualGross - totalExemptions);
    const annualTax = await this.calculateTax(taxableIncome, isNewRegime, fy);
    const monthlyTDS = Math.round(annualTax / 12);

    return {
      financialYear: fy,
      annualGross,
      previousEmployerIncome,
      otherIncomeSources,
      totalExemptions,
      taxableIncome,
      annualTax,
      monthlyTDS,
      isNewRegime,
    };
  }

  async getTaxShortfallAlert(employeeId: string, financialYear?: string) {
    const fy = financialYear ?? this.getCurrentFinancialYear();
    const liability = await this.calculateTaxLiability(employeeId, fy);
    const [startDate, endDate] = this.getFinancialYearDateRange(fy);

    const payslips = await this.prisma.payslip.findMany({
      where: {
        employeeId,
        payrollRun: {
          payDate: {
            gte: startDate,
            lte: endDate,
          },
        },
      },
      select: {
        tds: true,
        payrollRun: {
          select: { payDate: true },
        },
      },
    });

    const tdsDeductedYtd = payslips.reduce((sum, payslip) => sum + Number(payslip.tds), 0);
    const now = new Date();
    const fyEnd = endDate;
    const monthsRemaining = Math.max(
      0,
      (fyEnd.getFullYear() - now.getFullYear()) * 12 + (fyEnd.getMonth() - now.getMonth()) + 1
    );
    const shortfall = Math.max(0, Math.round((liability.annualTax - tdsDeductedYtd) * 100) / 100);
    const excess = Math.max(0, Math.round((tdsDeductedYtd - liability.annualTax) * 100) / 100);

    return {
      financialYear: fy,
      annualTaxLiability: liability.annualTax,
      tdsDeductedYtd: Math.round(tdsDeductedYtd * 100) / 100,
      shortfall,
      excess,
      status: shortfall > 0 ? 'SHORTFALL' : excess > 0 ? 'EXCESS' : 'BALANCED',
      monthlyCatchUpTds:
        shortfall > 0 && monthsRemaining > 0
          ? Math.round((shortfall / monthsRemaining) * 100) / 100
          : 0,
      monthsRemaining,
      recommendedRegime: liability.isNewRegime ? 'NEW_REGIME' : 'OLD_REGIME',
    };
  }

  async getYearEndTaxReconciliation(employeeId: string, financialYear?: string) {
    const fy = financialYear ?? this.getCurrentFinancialYear();
    const [startDate, endDate] = this.getFinancialYearDateRange(fy);
    const liability = await this.calculateTaxLiability(employeeId, fy);

    const payslips = await this.prisma.payslip.findMany({
      where: {
        employeeId,
        payrollRun: {
          payDate: {
            gte: startDate,
            lte: endDate,
          },
        },
      },
      select: {
        id: true,
        month: true,
        year: true,
        tds: true,
        payrollRun: {
          select: { payDate: true },
        },
      },
      orderBy: [{ year: 'asc' }, { month: 'asc' }],
    });

    const totalTdsDeducted = payslips.reduce((sum, row) => sum + Number(row.tds), 0);
    const reconciliationAmount = Math.round((liability.annualTax - totalTdsDeducted) * 100) / 100;
    const shortfall = Math.max(0, reconciliationAmount);
    const excess = Math.max(0, -reconciliationAmount);
    const isFinancialYearClosed = new Date().getTime() > endDate.getTime();

    return {
      financialYear: fy,
      period: {
        from: startDate.toISOString().split('T')[0],
        to: endDate.toISOString().split('T')[0],
      },
      annualTaxLiability: liability.annualTax,
      projectedMonthlyTds: liability.monthlyTDS,
      totalTdsDeducted: Math.round(totalTdsDeducted * 100) / 100,
      reconciliationAmount,
      shortfall,
      excess,
      status: shortfall > 0 ? 'SHORTFALL' : excess > 0 ? 'EXCESS' : 'BALANCED',
      yearClosed: isFinancialYearClosed,
      recommendation:
        shortfall > 0
          ? 'Recover pending TDS in final payroll or via direct recovery'
          : excess > 0
            ? 'Adjust excess deduction in final payroll or process refund'
            : 'No reconciliation action required',
      monthlyBreakup: payslips.map(row => ({
        payslipId: row.id,
        month: row.month,
        year: row.year,
        payDate: row.payrollRun?.payDate?.toISOString().split('T')[0] ?? null,
        tds: Number(row.tds),
      })),
    };
  }

  async compareRegimes(employeeId: string, financialYear?: string) {
    const fy = financialYear ?? this.getCurrentFinancialYear();
    const oldRegime = await this.calculateTaxLiability(employeeId, fy, false);
    const newRegime = await this.calculateTaxLiability(employeeId, fy, true);

    const betterRegime = oldRegime.annualTax <= newRegime.annualTax ? 'OLD_REGIME' : 'NEW_REGIME';
    const annualSavings = Math.abs(oldRegime.annualTax - newRegime.annualTax);

    return {
      financialYear: fy,
      oldRegime,
      newRegime,
      betterRegime,
      annualSavings,
      monthlySavings: Math.round((annualSavings / 12) * 100) / 100,
    };
  }

  async submitProof(
    declarationId: string,
    payload: {
      proofType: string;
      documentUrl: string;
      remarks?: string;
      title?: string;
      deadline?: string;
      submittedById?: string;
    }
  ) {
    const declaration = await this.findById(declarationId);
    if (declaration.status === DeclarationStatus.VERIFIED) {
      throw new BadRequestException('Cannot add proof to a verified declaration');
    }

    const proofs = this.parseProofDocuments(declaration.proofDocuments);
    const proof: TaxProofDocument = {
      id: randomUUID(),
      proofType: payload.proofType,
      documentUrl: payload.documentUrl,
      remarks: payload.remarks,
      title: payload.title,
      deadline: payload.deadline,
      status: 'SUBMITTED',
      submittedAt: new Date().toISOString(),
      submittedById: payload.submittedById,
    };
    proofs.push(proof);

    await this.prisma.taxDeclaration.update({
      where: { id: declarationId },
      data: {
        proofDocuments: proofs,
      },
    });

    return proof;
  }

  async listProofs(declarationId: string): Promise<TaxProofDocument[]> {
    const declaration = await this.findById(declarationId);
    return this.parseProofDocuments(declaration.proofDocuments);
  }

  async verifyProof(
    declarationId: string,
    proofId: string,
    verifierId: string,
    approved: boolean,
    comments?: string
  ) {
    const declaration = await this.findById(declarationId);
    const proofs = this.parseProofDocuments(declaration.proofDocuments);
    const proof = proofs.find(item => item.id === proofId);
    if (!proof) {
      throw new NotFoundException('Tax proof not found');
    }

    proof.status = approved ? 'APPROVED' : 'REJECTED';
    proof.comments = comments;
    proof.verifiedAt = new Date().toISOString();
    proof.verifiedById = verifierId;

    await this.prisma.taxDeclaration.update({
      where: { id: declarationId },
      data: {
        proofDocuments: proofs,
      },
    });

    return proof;
  }

  async generateForm12BB(declarationId: string) {
    const declaration = await this.findById(declarationId);
    const proofs = this.parseProofDocuments(declaration.proofDocuments);

    return {
      formType: 'FORM_12BB',
      financialYear: declaration.financialYear,
      employee: declaration.employee,
      generatedAt: new Date().toISOString(),
      sections: {
        hra: {
          annualRentPaid: Number(declaration.hraRentPaid),
          metroCity: declaration.hraMetroCity,
          landlordPAN: declaration.hraLandlordPAN,
        },
        section80C: {
          ppf: Number(declaration.section80C_PPF),
          elss: Number(declaration.section80C_ELSS),
          lic: Number(declaration.section80C_LIC),
          homeLoanPrincipal: Number(declaration.section80C_HomeLoan),
          tuitionFee: Number(declaration.section80C_TuitionFee),
          nsc: Number(declaration.section80C_NSC),
          other: Number(declaration.section80C_Other),
        },
        section80D: {
          self: Number(declaration.section80D_Self),
          parents: Number(declaration.section80D_Parents),
          preventive: Number(declaration.section80D_Preventive),
        },
        otherDeductions: {
          section80E_Education: Number(declaration.section80E_Education),
          section80G_Donations: Number(declaration.section80G_Donations),
          section80TTA_Savings: Number(declaration.section80TTA_Savings),
          section80CCD_NPS: Number(declaration.section80CCD_NPS),
          section80EE_HomeLoanInterest: Number(declaration.section80EE_HomeLoanInterest),
          section80EEA_HomeLoanInterest: Number(declaration.section80EEA_HomeLoanInterest),
          otherDeductions: Number(declaration.otherDeductions),
          homeLoanInterest: Number(declaration.homeLoanInterest),
        },
        income: {
          prevEmployerIncome: Number(declaration.prevEmployerIncome),
          prevEmployerTDS: Number(declaration.prevEmployerTDS),
          otherIncomeSources: Number(declaration.otherIncomeSources),
        },
      },
      proofDocuments: proofs,
    };
  }

  async generateForm16(employeeId: string, financialYear?: string) {
    const fy = financialYear ?? this.getCurrentFinancialYear();
    const [startDate, endDate] = this.getFinancialYearDateRange(fy);
    const declaration = await this.prisma.taxDeclaration.findFirst({
      where: {
        employeeId,
        financialYear: fy,
      },
      include: {
        employee: {
          select: {
            firstName: true,
            lastName: true,
            employeeCode: true,
            workEmail: true,
          },
        },
      },
    });

    const employee =
      declaration?.employee ??
      (await this.prisma.employee.findUnique({
        where: { id: employeeId },
        select: {
          firstName: true,
          lastName: true,
          employeeCode: true,
          workEmail: true,
        },
      }));

    if (!employee) {
      throw new NotFoundException('Employee not found');
    }

    const payslips = await this.prisma.payslip.findMany({
      where: {
        employeeId,
        payrollRun: {
          payDate: {
            gte: startDate,
            lte: endDate,
          },
        },
      },
      select: {
        month: true,
        year: true,
        grossEarnings: true,
        totalDeductions: true,
        netPay: true,
        tds: true,
      },
      orderBy: [{ year: 'asc' }, { month: 'asc' }],
    });

    const totals = payslips.reduce(
      (acc, payslip) => {
        acc.grossSalary += Number(payslip.grossEarnings);
        acc.totalDeductions += Number(payslip.totalDeductions);
        acc.netSalary += Number(payslip.netPay);
        acc.tdsDeducted += Number(payslip.tds);
        return acc;
      },
      { grossSalary: 0, totalDeductions: 0, netSalary: 0, tdsDeducted: 0 }
    );

    const liability = await this.calculateTaxLiability(employeeId, fy);
    const proofDocuments = declaration ? this.parseProofDocuments(declaration.proofDocuments) : [];

    return {
      formType: 'FORM_16',
      financialYear: fy,
      period: {
        from: startDate.toISOString().split('T')[0],
        to: endDate.toISOString().split('T')[0],
      },
      generatedAt: new Date().toISOString(),
      employee,
      totals: {
        grossSalary: Math.round(totals.grossSalary * 100) / 100,
        totalDeductions: Math.round(totals.totalDeductions * 100) / 100,
        netSalary: Math.round(totals.netSalary * 100) / 100,
        tdsDeducted: Math.round(totals.tdsDeducted * 100) / 100,
      },
      projected: liability,
      declarationStatus: declaration?.status ?? null,
      proofDocuments,
      monthlyBreakup: payslips.map(payslip => ({
        month: payslip.month,
        year: payslip.year,
        grossEarnings: Number(payslip.grossEarnings),
        totalDeductions: Number(payslip.totalDeductions),
        netPay: Number(payslip.netPay),
        tds: Number(payslip.tds),
      })),
    };
  }

  async generateTaxAuditReport(companyId: string, financialYear: string) {
    const declarations = await this.prisma.taxDeclaration.findMany({
      where: {
        financialYear,
        employee: { companyId },
      },
      include: {
        employee: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            employeeCode: true,
          },
        },
      },
      orderBy: {
        employee: {
          firstName: 'asc',
        },
      },
    });

    const statusCounts = declarations.reduce(
      (acc, declaration) => {
        acc[declaration.status] = (acc[declaration.status] ?? 0) + 1;
        return acc;
      },
      {} as Record<string, number>
    );

    const totalDeclared80C = declarations.reduce((sum, declaration) => {
      const value =
        Number(declaration.section80C_PPF) +
        Number(declaration.section80C_ELSS) +
        Number(declaration.section80C_LIC) +
        Number(declaration.section80C_HomeLoan) +
        Number(declaration.section80C_TuitionFee) +
        Number(declaration.section80C_NSC) +
        Number(declaration.section80C_Other);
      return sum + Math.min(150000, value);
    }, 0);

    return {
      companyId,
      financialYear,
      generatedAt: new Date().toISOString(),
      totals: {
        declarations: declarations.length,
        verified: statusCounts[DeclarationStatus.VERIFIED] ?? 0,
        submitted: statusCounts[DeclarationStatus.SUBMITTED] ?? 0,
        draft: statusCounts[DeclarationStatus.DRAFT] ?? 0,
        rejected: statusCounts[DeclarationStatus.REJECTED] ?? 0,
        totalDeclared80C: Math.round(totalDeclared80C * 100) / 100,
      },
      declarations: declarations.map(declaration => ({
        id: declaration.id,
        status: declaration.status,
        employee: declaration.employee,
        isNewRegime: declaration.isNewRegime,
        verifiedAt: declaration.verifiedAt,
        declared80C: Math.min(
          150000,
          Number(declaration.section80C_PPF) +
            Number(declaration.section80C_ELSS) +
            Number(declaration.section80C_LIC) +
            Number(declaration.section80C_HomeLoan) +
            Number(declaration.section80C_TuitionFee) +
            Number(declaration.section80C_NSC) +
            Number(declaration.section80C_Other)
        ),
        proofCount: this.parseProofDocuments(declaration.proofDocuments).length,
      })),
    };
  }

  private async calculateTax(
    taxableIncome: number,
    isNewRegime: boolean,
    financialYear?: string
  ): Promise<number> {
    // Get current FY if not provided
    const fy = financialYear || this.getCurrentFinancialYear();

    // Fetch tax slabs from database
    const regime = isNewRegime ? 'NEW_REGIME' : 'OLD_REGIME';
    const slabs = await this.prisma.taxSlab.findMany({
      where: {
        financialYear: fy,
        regime,
        isActive: true,
        effectiveFrom: { lte: new Date() },
        OR: [{ effectiveTo: null }, { effectiveTo: { gte: new Date() } }],
      },
      orderBy: {
        minIncome: 'asc',
      },
    });

    if (slabs.length === 0) {
      throw new NotFoundException(
        `No tax slabs found for ${regime} regime in FY ${fy}. Please configure tax slabs.`
      );
    }

    // Find applicable slab for the taxable income
    let tax = 0;
    for (const slab of slabs) {
      const minIncome = Number(slab.minIncome);
      const maxIncome = slab.maxIncome ? Number(slab.maxIncome) : Infinity;

      // Check if income falls in this slab
      if (taxableIncome > minIncome) {
        const incomeInSlab = Math.min(taxableIncome, maxIncome) - minIncome;
        const taxRate = Number(slab.taxRate);
        tax = Number(slab.baseTax) + incomeInSlab * taxRate;
      }

      // If we've reached the slab containing the income, we're done
      if (taxableIncome <= maxIncome) {
        break;
      }
    }

    // Apply Section 87A rebate to base tax BEFORE cess (a resident with income within the
    // threshold pays zero tax). Without this the low-income TDS is systematically over-withheld.
    const rebate = this.getSection87ARebate(taxableIncome, tax, isNewRegime);
    const taxAfterRebate = Math.max(0, tax - rebate);

    // Apply cess (health & education cess)
    const cessRate = slabs[0]?.cessRate ? Number(slabs[0].cessRate) : 0.04;
    const totalTax = taxAfterRebate * (1 + cessRate);

    return Math.round(totalTax);
  }

  private getCurrentFinancialYear(): string {
    const now = new Date();
    const month = now.getMonth();
    const year = now.getFullYear();

    // FY starts in April
    if (month >= 3) {
      return `${year}-${(year + 1).toString().slice(-2)}`;
    } else {
      return `${year - 1}-${year.toString().slice(-2)}`;
    }
  }

  private parseProofDocuments(rawProofDocuments: unknown): TaxProofDocument[] {
    if (!rawProofDocuments || !Array.isArray(rawProofDocuments)) {
      return [];
    }
    return rawProofDocuments
      .filter((item): item is Record<string, unknown> => !!item && typeof item === 'object')
      .map(item => {
        const status: TaxProofStatus =
          item.status === 'APPROVED' || item.status === 'REJECTED' || item.status === 'SUBMITTED'
            ? item.status
            : 'SUBMITTED';
        return {
          id: typeof item.id === 'string' ? item.id : randomUUID(),
          proofType: typeof item.proofType === 'string' ? item.proofType : 'OTHER',
          documentUrl: typeof item.documentUrl === 'string' ? item.documentUrl : '',
          title: typeof item.title === 'string' ? item.title : undefined,
          remarks: typeof item.remarks === 'string' ? item.remarks : undefined,
          status,
          comments: typeof item.comments === 'string' ? item.comments : undefined,
          deadline: typeof item.deadline === 'string' ? item.deadline : undefined,
          submittedAt:
            typeof item.submittedAt === 'string' ? item.submittedAt : new Date().toISOString(),
          submittedById: typeof item.submittedById === 'string' ? item.submittedById : undefined,
          verifiedAt: typeof item.verifiedAt === 'string' ? item.verifiedAt : undefined,
          verifiedById: typeof item.verifiedById === 'string' ? item.verifiedById : undefined,
        };
      })
      .filter(item => item.documentUrl.length > 0);
  }

  private getFinancialYearDateRange(financialYear: string): [Date, Date] {
    const [startYearRaw, endYearRaw] = financialYear.split('-');
    const startYear = Number(startYearRaw);
    const endSuffix = Number(endYearRaw);
    if (!Number.isInteger(startYear) || !Number.isInteger(endSuffix)) {
      throw new BadRequestException(`Invalid financial year format: ${financialYear}`);
    }

    const endYear = Math.floor(startYear / 100) * 100 + endSuffix;
    const normalizedEndYear = endYear < startYear ? endYear + 100 : endYear;

    const start = new Date(Date.UTC(startYear, 3, 1, 0, 0, 0));
    const end = new Date(Date.UTC(normalizedEndYear, 2, 31, 23, 59, 59, 999));
    return [start, end];
  }

  private buildEmptyTaxLiability(financialYear: string, isNewRegime: boolean) {
    return {
      financialYear,
      annualGross: 0,
      previousEmployerIncome: 0,
      otherIncomeSources: 0,
      totalExemptions: 0,
      taxableIncome: 0,
      annualTax: 0,
      monthlyTDS: 0,
      isNewRegime,
    };
  }
}
