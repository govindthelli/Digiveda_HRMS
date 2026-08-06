import { registerAs } from '@nestjs/config';
import { getRequiredEnv, getRequiredIntegerEnv } from './env.util';

export default registerAs('app', () => ({
  nodeEnv: getRequiredEnv('NODE_ENV'),
  port: getRequiredIntegerEnv('API_PORT'),
  baseUrl: getRequiredEnv('APP_BASE_URL'),
  prefix: getRequiredEnv('API_PREFIX'),
  corsOrigins: getRequiredEnv('CORS_ORIGINS')
    .split(',')
    .map(origin => origin.trim())
    .filter(Boolean),
  uploadPath: getRequiredEnv('UPLOAD_PATH'),
  maxFileSize: getRequiredIntegerEnv('MAX_FILE_SIZE'),
}));
