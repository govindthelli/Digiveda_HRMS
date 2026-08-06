import { registerAs } from '@nestjs/config';
import { getRequiredEnv, getRequiredIntegerEnv, getOptionalEnv } from './env.util';

export default registerAs('database', () => ({
  url: getRequiredEnv('DATABASE_URL'),
  redisHost: getRequiredEnv('REDIS_HOST'),
  redisPort: getRequiredIntegerEnv('REDIS_PORT'),
  redisPassword: getOptionalEnv('REDIS_PASSWORD'),
}));
