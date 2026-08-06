import { Request } from 'express';

export interface AuthenticatedUser {
  id: string;
  email: string;
  roleId?: string;
  companyId?: string;
  isActive?: boolean;
  role?: {
    id?: string;
    name?: string;
    code?: string;
    displayCode?: string | null;
    systemKey?: string | null;
    effectiveCode?: string | null;
  };
  employee?: {
    id: string;
    companyId?: string | null;
    [key: string]: unknown;
  };
  [key: string]: unknown;
}

export interface AuthenticatedRequest extends Request {
  user: AuthenticatedUser;
}
