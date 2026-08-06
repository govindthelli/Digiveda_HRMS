import { DocumentBuilder } from '@nestjs/swagger';

export const createSwaggerConfig = () =>
  new DocumentBuilder()
    .setTitle('HRMS Ultimate Enterprise API')
    .setDescription('Complete Human Resource Management System API Documentation')
    .setVersion('1.0')
    .addBearerAuth(
      {
        type: 'http',
        scheme: 'bearer',
        bearerFormat: 'JWT',
        name: 'JWT',
        description: 'Enter JWT token',
        in: 'header',
      },
      'JWT-auth'
    )
    .addTag('Auth', 'Authentication endpoints')
    .addTag('Users', 'User management endpoints')
    .addTag('Roles', 'Role and permission management')
    .addTag('Companies', 'Company configuration')
    .addTag('Departments', 'Department management')
    .addTag('Designations', 'Designation management')
    .addTag('Grades', 'Grade/Band management')
    .addTag('Locations', 'Office location management')
    .addTag('Employees', 'Employee master data')
    .build();

export const swaggerSetupOptions = {
  swaggerOptions: {
    persistAuthorization: true,
  },
} as const;
