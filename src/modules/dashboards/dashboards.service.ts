import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../common/prisma';
import { CreateDashboardDto, UpdateDashboardDto, CreateWidgetDto, UpdateWidgetDto } from './dto';

type DashboardActorContext = {
  employeeId?: string;
  companyId?: string;
  roleCode?: string | null;
};

@Injectable()
export class DashboardsService {
  constructor(private prisma: PrismaService) {}

  private toJsonValue(value: unknown, fallback?: Prisma.InputJsonValue) {
    if (value === undefined) {
      return fallback ?? Prisma.JsonNull;
    }
    return value as Prisma.InputJsonValue;
  }

  async create(dto: CreateDashboardDto, actor: DashboardActorContext) {
    const ownerId = this.requireEmployeeId(actor);
    const companyId = this.resolveActorCompanyId(actor, dto.companyId);
    this.assertAnalyticsAccess(actor);

    return this.prisma.customDashboard.create({
      data: {
        name: dto.name,
        description: dto.description,
        layout: this.toJsonValue(dto.layout, { type: 'grid', columns: 12 }),
        isDefault: dto.isDefault ?? false,
        isPublic: dto.isPublic ?? false,
        companyId,
        ownerId,
      },
    });
  }

  async findAll(companyId: string, actor: DashboardActorContext, includeAllCompany = false) {
    const scopedCompanyId = this.resolveActorCompanyId(actor, companyId);
    const ownerId = this.requireEmployeeId(actor);
    this.assertAnalyticsAccess(actor);
    const canManageCompanyDashboards =
      includeAllCompany && this.isAnalyticsAdminRole(actor.roleCode);

    return this.prisma.customDashboard.findMany({
      where: {
        companyId: scopedCompanyId,
        ...(canManageCompanyDashboards ? {} : { OR: [{ ownerId }, { isPublic: true }] }),
      },
      include: {
        owner: { select: { id: true, firstName: true, lastName: true } },
        widgets: { orderBy: { createdAt: 'asc' } },
        _count: { select: { widgets: true } },
      },
      orderBy: [{ isDefault: 'desc' }, { updatedAt: 'desc' }],
    });
  }

  async findOne(id: string, actor: DashboardActorContext) {
    this.assertAnalyticsAccess(actor);
    const dashboard = await this.findDashboardRecord(id);

    if (!dashboard) throw new NotFoundException('Dashboard not found');
    this.assertCanViewDashboard(dashboard, actor);
    return dashboard;
  }

  async update(id: string, dto: UpdateDashboardDto, actor: DashboardActorContext) {
    const dashboard = await this.findDashboardForManagement(id, actor);
    return this.prisma.customDashboard.update({
      where: { id: dashboard.id },
      data: {
        ...(dto.name !== undefined ? { name: dto.name } : {}),
        ...(dto.description !== undefined ? { description: dto.description } : {}),
        ...(dto.layout !== undefined ? { layout: this.toJsonValue(dto.layout) } : {}),
        ...(dto.isDefault !== undefined ? { isDefault: dto.isDefault } : {}),
        ...(dto.isPublic !== undefined ? { isPublic: dto.isPublic } : {}),
      },
    });
  }

  async remove(id: string, actor: DashboardActorContext) {
    const dashboard = await this.findDashboardForManagement(id, actor);
    return this.prisma.customDashboard.delete({ where: { id: dashboard.id } });
  }

  async duplicate(id: string, actor: DashboardActorContext) {
    const source = await this.findOne(id, actor);
    const ownerId = this.requireEmployeeId(actor);
    const companyId = this.requireCompanyId(actor);
    const dashboard = await this.prisma.customDashboard.create({
      data: {
        name: `${source.name} (Copy)`,
        description: source.description,
        layout: this.toJsonValue(source.layout, { type: 'grid', columns: 12 }),
        isDefault: false,
        isPublic: false,
        companyId,
        ownerId,
      },
    });

    if (source.widgets.length > 0) {
      await this.prisma.dashboardWidget.createMany({
        data: source.widgets.map(w => ({
          dashboardId: dashboard.id,
          title: w.title,
          widgetType: w.widgetType,
          dataSource: w.dataSource,
          config: this.toJsonValue(w.config),
          position: this.toJsonValue(w.position),
          size: this.toJsonValue(w.size),
          refreshInterval: w.refreshInterval,
        })),
      });
    }

    return this.findOne(dashboard.id, actor);
  }

  // ─── WIDGETS ───────────────────────────────────────────────────────
  async addWidget(dto: CreateWidgetDto, actor: DashboardActorContext) {
    const dashboard = await this.findDashboardForManagement(dto.dashboardId, actor);
    return this.prisma.dashboardWidget.create({
      data: {
        dashboardId: dashboard.id,
        title: dto.title,
        widgetType: dto.widgetType,
        dataSource: dto.dataSource,
        config: this.toJsonValue(dto.config),
        position: this.toJsonValue(dto.position),
        size: this.toJsonValue(dto.size),
        refreshInterval: dto.refreshInterval,
      },
    });
  }

  async updateWidget(widgetId: string, dto: UpdateWidgetDto, actor: DashboardActorContext) {
    const widget = await this.findWidgetOrThrow(widgetId);
    await this.findDashboardForManagement(widget.dashboardId, actor);
    return this.prisma.dashboardWidget.update({
      where: { id: widgetId },
      data: {
        ...(dto.title !== undefined ? { title: dto.title } : {}),
        ...(dto.widgetType !== undefined ? { widgetType: dto.widgetType } : {}),
        ...(dto.dataSource !== undefined ? { dataSource: dto.dataSource } : {}),
        ...(dto.config !== undefined ? { config: this.toJsonValue(dto.config) } : {}),
        ...(dto.position !== undefined ? { position: this.toJsonValue(dto.position) } : {}),
        ...(dto.size !== undefined ? { size: this.toJsonValue(dto.size) } : {}),
        ...(dto.refreshInterval !== undefined ? { refreshInterval: dto.refreshInterval } : {}),
      },
    });
  }

  async removeWidget(widgetId: string, actor: DashboardActorContext) {
    const widget = await this.findWidgetOrThrow(widgetId);
    await this.findDashboardForManagement(widget.dashboardId, actor);
    return this.prisma.dashboardWidget.delete({ where: { id: widgetId } });
  }

  async updateWidgetPositions(
    dashboardId: string,
    positions: Array<{ id: string; position: Record<string, unknown> }>,
    actor: DashboardActorContext
  ) {
    const dashboard = await this.findDashboardForManagement(dashboardId, actor);
    if (!Array.isArray(positions)) {
      throw new BadRequestException('positions must be an array');
    }
    const widgetIds = Array.from(new Set(positions.map(position => position.id).filter(Boolean)));
    const widgets =
      widgetIds.length === 0
        ? []
        : await this.prisma.dashboardWidget.findMany({
            where: {
              id: { in: widgetIds },
              dashboardId: dashboard.id,
            },
            select: { id: true },
          });

    if (widgets.length !== widgetIds.length) {
      throw new NotFoundException('One or more widgets do not belong to the selected dashboard');
    }

    const ops = positions.map(p =>
      this.prisma.dashboardWidget.update({
        where: { id: p.id },
        data: { position: this.toJsonValue(p.position) },
      })
    );
    await this.prisma.$transaction(ops);
    return { success: true };
  }

  // ─── WIDGET CATALOG ────────────────────────────────────────────────
  getWidgetCatalog() {
    return [
      {
        type: 'kpi_card',
        name: 'KPI Card',
        description: 'Single metric display',
        dataSources: ['headcount', 'attrition', 'hiring', 'attendance', 'leaves', 'payroll'],
      },
      {
        type: 'bar_chart',
        name: 'Bar Chart',
        description: 'Vertical/horizontal bar chart',
        dataSources: [
          'department_distribution',
          'grade_distribution',
          'leave_by_type',
          'expense_by_category',
        ],
      },
      {
        type: 'line_chart',
        name: 'Line Chart',
        description: 'Trend line chart',
        dataSources: [
          'hiring_trend',
          'attrition_trend',
          'attendance_trend',
          'payroll_trend',
          'mood_trend',
        ],
      },
      {
        type: 'pie_chart',
        name: 'Pie Chart',
        description: 'Pie/donut chart',
        dataSources: ['gender_distribution', 'employment_type', 'work_mode', 'leave_status'],
      },
      {
        type: 'table',
        name: 'Data Table',
        description: 'Tabular data display',
        dataSources: [
          'pending_approvals',
          'recent_hires',
          'upcoming_birthdays',
          'expiring_documents',
        ],
      },
      {
        type: 'heatmap',
        name: 'Heat Map',
        description: 'Heat map visualization',
        dataSources: ['attendance_heatmap', 'leave_heatmap'],
      },
      {
        type: 'gauge',
        name: 'Gauge',
        description: 'Gauge/meter display',
        dataSources: ['engagement_score', 'attendance_rate', 'goal_completion'],
      },
      {
        type: 'list',
        name: 'Activity List',
        description: 'Recent activity feed',
        dataSources: ['recent_activity', 'announcements', 'birthdays_today'],
      },
      {
        type: 'geo_visualization',
        name: 'Geo Visualization',
        description: 'Geographic workforce distribution map',
        dataSources: ['workforce_geo', 'workforce_by_country', 'workforce_by_state'],
      },
    ];
  }

  // ─── WIDGET DATA RESOLUTION ────────────────────────────────────────
  // Resolves a widget's configured dataSource to real, company-scoped values so
  // custom dashboards render actual data (not just stored widget definitions).
  async resolveWidgetData(
    dataSource: string,
    actor: DashboardActorContext,
    requestedCompanyId?: string
  ) {
    this.assertAnalyticsAccess(actor);
    const companyId = this.resolveActorCompanyId(actor, requestedCompanyId);
    const company = { companyId };
    const activeWhere = { ...company, isActive: true };
    const source = (dataSource || '').trim();

    const breakdownByField = async (
      field: 'gender' | 'employmentType' | 'workMode',
      fallback = 'Unknown'
    ) => {
      const rows = await this.prisma.employee.groupBy({
        by: [field],
        where: activeWhere,
        _count: { _all: true },
      });
      return {
        dataSource: source,
        type: 'breakdown' as const,
        items: rows.map(r => ({
          label: (r[field] as string | null) ?? fallback,
          value: r._count._all,
        })),
      };
    };

    switch (source) {
      case 'headcount': {
        const value = await this.prisma.employee.count({ where: activeWhere });
        return { dataSource: source, type: 'metric' as const, value, label: 'Active headcount' };
      }
      case 'attrition':
      case 'attrition_trend': {
        const year = new Date().getFullYear();
        const start = new Date(year, 0, 1);
        if (source === 'attrition') {
          const value = await this.prisma.employee.count({
            where: { ...company, employmentStatus: 'TERMINATED', lastWorkingDate: { gte: start } },
          });
          return { dataSource: source, type: 'metric' as const, value, label: 'Exits this year' };
        }
        const exits = await this.prisma.employee.findMany({
          where: { ...company, employmentStatus: 'TERMINATED', lastWorkingDate: { gte: start } },
          select: { lastWorkingDate: true },
        });
        return {
          dataSource: source,
          type: 'series' as const,
          series: this.bucketByMonth(exits.map(e => e.lastWorkingDate)),
        };
      }
      case 'hiring':
      case 'recent_hires': {
        const start = new Date();
        start.setDate(start.getDate() - 90);
        const value = await this.prisma.employee.count({
          where: { ...activeWhere, dateOfJoining: { gte: start } },
        });
        return { dataSource: source, type: 'metric' as const, value, label: 'Hires (90 days)' };
      }
      case 'hiring_trend': {
        const start = new Date();
        start.setMonth(start.getMonth() - 5, 1);
        const hires = await this.prisma.employee.findMany({
          where: { ...company, dateOfJoining: { gte: start } },
          select: { dateOfJoining: true },
        });
        return {
          dataSource: source,
          type: 'series' as const,
          series: this.bucketByMonth(hires.map(h => h.dateOfJoining)),
        };
      }
      case 'gender_distribution':
        return breakdownByField('gender');
      case 'employment_type':
        return breakdownByField('employmentType');
      case 'work_mode':
        return breakdownByField('workMode');
      case 'department_distribution': {
        const rows = await this.prisma.employee.groupBy({
          by: ['departmentId'],
          where: activeWhere,
          _count: { _all: true },
        });
        const ids = rows.map(r => r.departmentId).filter((x): x is string => Boolean(x));
        const depts = await this.prisma.department.findMany({
          where: { id: { in: ids } },
          select: { id: true, name: true },
        });
        const nameById = new Map(depts.map(d => [d.id, d.name]));
        return {
          dataSource: source,
          type: 'breakdown' as const,
          items: rows.map(r => ({
            label: r.departmentId ? (nameById.get(r.departmentId) ?? 'Unknown') : 'Unassigned',
            value: r._count._all,
          })),
        };
      }
      case 'grade_distribution': {
        const rows = await this.prisma.employee.groupBy({
          by: ['gradeId'],
          where: activeWhere,
          _count: { _all: true },
        });
        const ids = rows.map(r => r.gradeId).filter((x): x is string => Boolean(x));
        const grades = await this.prisma.grade.findMany({
          where: { id: { in: ids } },
          select: { id: true, name: true },
        });
        const nameById = new Map(grades.map(g => [g.id, g.name]));
        return {
          dataSource: source,
          type: 'breakdown' as const,
          items: rows.map(r => ({
            label: r.gradeId ? (nameById.get(r.gradeId) ?? 'Unknown') : 'Unassigned',
            value: r._count._all,
          })),
        };
      }
      case 'leave_status': {
        const rows = await this.prisma.leaveRequest.groupBy({
          by: ['status'],
          where: { employee: { companyId } },
          _count: { _all: true },
        });
        return {
          dataSource: source,
          type: 'breakdown' as const,
          items: rows.map(r => ({ label: String(r.status), value: r._count._all })),
        };
      }
      case 'pending_approvals': {
        const value = await this.prisma.leaveRequest.count({
          where: { employee: { companyId }, status: 'PENDING' },
        });
        return {
          dataSource: source,
          type: 'metric' as const,
          value,
          label: 'Pending leave approvals',
        };
      }
      case 'attendance_rate': {
        const today = new Date();
        today.setHours(0, 0, 0, 0);
        const [present, total] = await Promise.all([
          this.prisma.attendance.count({
            where: { employee: { companyId }, date: today, status: 'PRESENT' },
          }),
          this.prisma.employee.count({ where: activeWhere }),
        ]);
        return {
          dataSource: source,
          type: 'gauge' as const,
          value: total > 0 ? Math.round((present / total) * 100) : 0,
          unit: '%',
          label: 'Attendance rate (today)',
        };
      }
      default:
        return {
          dataSource: source,
          type: 'unavailable' as const,
          message: `No data resolver is configured for "${source}" yet.`,
        };
    }
  }

  /** Bucket a list of dates into the last 6 calendar months as a {label,value} series. */
  private bucketByMonth(dates: Array<Date | null>) {
    const buckets = new Map<string, number>();
    const now = new Date();
    for (let i = 5; i >= 0; i--) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      buckets.set(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`, 0);
    }
    for (const date of dates) {
      if (!date) continue;
      const d = new Date(date);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      if (buckets.has(key)) buckets.set(key, (buckets.get(key) ?? 0) + 1);
    }
    return Array.from(buckets.entries()).map(([label, value]) => ({ label, value }));
  }

  private async findDashboardRecord(id: string) {
    return this.prisma.customDashboard.findUnique({
      where: { id },
      include: {
        owner: { select: { id: true, firstName: true, lastName: true } },
        widgets: { orderBy: { createdAt: 'asc' } },
      },
    });
  }

  private async findDashboardForManagement(id: string, actor: DashboardActorContext) {
    this.assertAnalyticsAccess(actor);
    const dashboard = await this.findDashboardRecord(id);
    if (!dashboard) {
      throw new NotFoundException('Dashboard not found');
    }
    this.assertCanManageDashboard(dashboard, actor);
    return dashboard;
  }

  private async findWidgetOrThrow(widgetId: string) {
    const widget = await this.prisma.dashboardWidget.findUnique({
      where: { id: widgetId },
      select: { id: true, dashboardId: true },
    });

    if (!widget) {
      throw new NotFoundException('Widget not found');
    }

    return widget;
  }

  private requireEmployeeId(actor: DashboardActorContext) {
    const employeeId = String(actor.employeeId || '').trim();
    if (!employeeId) {
      throw new BadRequestException('Employee profile is required for dashboard operations');
    }
    return employeeId;
  }

  private requireCompanyId(actor: DashboardActorContext) {
    const companyId = String(actor.companyId || '').trim();
    if (!companyId) {
      throw new BadRequestException('Company context is required for dashboard operations');
    }
    return companyId;
  }

  private resolveActorCompanyId(actor: DashboardActorContext, requestedCompanyId?: string) {
    const companyId = this.requireCompanyId(actor);
    const requested = String(requestedCompanyId || '').trim();
    if (requested && requested !== companyId) {
      throw new ForbiddenException('Cross-company dashboard access is not allowed');
    }
    return companyId;
  }

  private assertAnalyticsAccess(actor: DashboardActorContext) {
    if (!this.isAnalyticsRole(actor.roleCode)) {
      throw new ForbiddenException('You do not have access to analytics dashboards');
    }
  }

  private assertCanViewDashboard(
    dashboard: { companyId: string; ownerId: string; isPublic: boolean },
    actor: DashboardActorContext
  ) {
    const employeeId = this.requireEmployeeId(actor);
    const companyId = this.requireCompanyId(actor);
    if (dashboard.companyId !== companyId) {
      throw new ForbiddenException('Cross-company dashboard access is not allowed');
    }
    if (
      dashboard.ownerId !== employeeId &&
      !dashboard.isPublic &&
      !this.isAnalyticsAdminRole(actor.roleCode)
    ) {
      throw new ForbiddenException('You can only access your own or public dashboards');
    }
  }

  private assertCanManageDashboard(
    dashboard: { companyId: string; ownerId: string },
    actor: DashboardActorContext
  ) {
    const employeeId = this.requireEmployeeId(actor);
    const companyId = this.requireCompanyId(actor);
    if (dashboard.companyId !== companyId) {
      throw new ForbiddenException('Cross-company dashboard access is not allowed');
    }
    if (dashboard.ownerId !== employeeId && !this.isAnalyticsAdminRole(actor.roleCode)) {
      throw new ForbiddenException('Only the dashboard owner can modify this dashboard');
    }
  }

  private isAnalyticsAdminRole(roleCode?: string | null) {
    const normalized = String(roleCode || '')
      .trim()
      .toUpperCase();
    return ['SUPER_ADMIN', 'HR_ADMIN', 'ADMIN'].includes(normalized);
  }

  private isAnalyticsRole(roleCode?: string | null) {
    const normalized = String(roleCode || '')
      .trim()
      .toUpperCase();
    return ['SUPER_ADMIN', 'HR_ADMIN', 'HR_MANAGER', 'ADMIN', 'MANAGER', 'FINANCE_ADMIN'].includes(
      normalized
    );
  }
}
