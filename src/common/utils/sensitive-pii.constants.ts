export const ENCRYPTED_SENSITIVE_STRING_PREFIX = 'enc::';

export const SENSITIVE_PII_SCALAR_FIELDS_BY_MODEL = {
  Company: ['gstin', 'pan', 'cin', 'tan'],
  Employee: [
    'workEmail',
    'personalEmail',
    'mobileWork',
    'mobilePersonal',
    'secondaryEmail',
    'emergencyContactName',
    'emergencyContactNumber',
    'emergencyContactRelation',
  ],
  EmployeeFamily: ['name', 'mobileNumber', 'email'],
  EmployeeDocument: ['documentNumber'],
  EmployeeBankAccount: ['accountNumber', 'iban'],
  EmployeeExperience: ['referenceName', 'referenceContact', 'referenceEmail'],
  EmployeeStatutoryProfile: [
    'pfNumber',
    'uanNumber',
    'esiIpNumber',
    'ptRegistrationNumber',
    'lwfRegistrationNumber',
  ],
  InsuranceECard: ['cardNumber'],
  Payslip: ['accountNumber'],
  TaxDeclaration: ['hraLandlordPAN', 'homeLoanLenderPAN'],
} as const satisfies Record<string, readonly string[]>;

export const SENSITIVE_SECRET_SCALAR_FIELDS_BY_MODEL = {
  CorporateCard: ['cardToken'],
  WebhookEndpoint: ['secret'],
} as const satisfies Record<string, readonly string[]>;

export const ENCRYPTED_SENSITIVE_SCALAR_FIELDS_BY_MODEL = {
  ...SENSITIVE_PII_SCALAR_FIELDS_BY_MODEL,
  ...SENSITIVE_SECRET_SCALAR_FIELDS_BY_MODEL,
} as const satisfies Record<string, readonly string[]>;

export function isEncryptedSensitiveString(value: unknown): value is string {
  return typeof value === 'string' && value.startsWith(ENCRYPTED_SENSITIVE_STRING_PREFIX);
}
