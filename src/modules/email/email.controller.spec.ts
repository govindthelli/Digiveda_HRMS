import { Reflector } from '@nestjs/core';
import { PERMISSIONS_KEY } from '../../common/decorators/permissions.decorator';
import { ROLES_KEY } from '../../common/decorators/roles.decorator';
import { EmailController } from './email.controller';

describe('EmailController', () => {
  const reflector = new Reflector();
  const emailService = {
    verifyAdminConnection: jest.fn(),
    sendAdminTest: jest.fn(),
  };
  const controller = new EmailController(emailService as never);

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('requires an admin role and admin-config:update on both routes', () => {
    for (const handler of [
      controller.testConnection,
      controller.sendTest,
      controller.listTemplates,
      controller.createTemplate,
      controller.updateTemplate,
      controller.previewTemplate,
    ]) {
      expect(reflector.get(ROLES_KEY, handler)).toEqual(['SUPER_ADMIN', 'ADMIN', 'HR_ADMIN']);
      expect(reflector.get(PERMISSIONS_KEY, handler)).toEqual(['admin-config:update']);
    }
  });

  it('checks the connection for the signed-in user and returns the service result', async () => {
    emailService.verifyAdminConnection.mockResolvedValue({
      ok: true,
      check: 'connection',
      message: 'SMTP connection verified. No message was sent.',
    });

    await expect(controller.testConnection({ id: 'actor-1', email: 'admin@test.local' })).resolves.toEqual(
      expect.objectContaining({ ok: true, check: 'connection' })
    );
    expect(emailService.verifyAdminConnection).toHaveBeenCalledWith('actor-1');
  });

  it('sends the test only to the signed-in account email', async () => {
    emailService.sendAdminTest.mockResolvedValue({
      ok: true,
      check: 'send',
      message: 'accepted',
    });

    await controller.sendTest({ id: 'actor-1', email: 'admin@test.local' });

    expect(emailService.sendAdminTest).toHaveBeenCalledWith('actor-1', 'admin@test.local');
  });
});
