import { registerAs } from '@nestjs/config';
import { StorageProvider } from '../modules/file-upload/interfaces/file-upload.interface';
import {
  getDefinedEnv,
  getOptionalEnv,
  getRequiredBooleanEnv,
  getRequiredEnv,
  getRequiredNumberEnv,
} from './env.util';

function normalizeStorageProvider(value: string): StorageProvider {
  const normalizedValue = value.trim().toLowerCase();

  if (
    normalizedValue === StorageProvider.LOCAL ||
    normalizedValue === StorageProvider.CLOUDINARY ||
    normalizedValue === StorageProvider.S3 ||
    normalizedValue === StorageProvider.AZURE_BLOB
  ) {
    return normalizedValue as StorageProvider;
  }

  throw new Error(
    `FILE_UPLOAD_PROVIDER must be one of: ${Object.values(StorageProvider).join(', ')}`
  );
}

export default registerAs('fileUpload', () => {
  const enableVirusScan = getRequiredBooleanEnv('FILE_UPLOAD_ENABLE_VIRUS_SCAN');
  const signatureMaxAgeHours = enableVirusScan
    ? getRequiredNumberEnv('FILE_UPLOAD_CLAMAV_SIGNATURE_MAX_AGE_HOURS')
    : undefined;

  if (signatureMaxAgeHours !== undefined && signatureMaxAgeHours <= 0) {
    throw new Error(
      'FATAL: Environment variable "FILE_UPLOAD_CLAMAV_SIGNATURE_MAX_AGE_HOURS" must be greater than 0'
    );
  }

  return {
    defaultProvider: normalizeStorageProvider(getRequiredEnv('FILE_UPLOAD_PROVIDER')),
    enableVirusScan,
    clamav: {
      signatureMaxAgeHours,
    },
    local: {
      uploadPath: getRequiredEnv('UPLOAD_PATH'),
      publicPath: getRequiredEnv('FILE_UPLOAD_LOCAL_PUBLIC_PATH'),
    },
    cloudinary: {
      cloudName: getDefinedEnv('FILE_UPLOAD_CLOUDINARY_CLOUD_NAME'),
      apiKey: getDefinedEnv('FILE_UPLOAD_CLOUDINARY_API_KEY'),
      apiSecret: getDefinedEnv('FILE_UPLOAD_CLOUDINARY_API_SECRET'),
      secure: getRequiredBooleanEnv('FILE_UPLOAD_CLOUDINARY_SECURE'),
    },
    s3: {
      accessKeyId: getDefinedEnv('FILE_UPLOAD_S3_ACCESS_KEY_ID'),
      secretAccessKey: getDefinedEnv('FILE_UPLOAD_S3_SECRET_ACCESS_KEY'),
      region: getRequiredEnv('FILE_UPLOAD_S3_REGION'),
      bucket: getDefinedEnv('FILE_UPLOAD_S3_BUCKET'),
      endpoint: getOptionalEnv('FILE_UPLOAD_S3_ENDPOINT'),
      forcePathStyle: getRequiredBooleanEnv('FILE_UPLOAD_S3_FORCE_PATH_STYLE'),
    },
    azureBlob: {
      connectionString: getDefinedEnv('FILE_UPLOAD_AZURE_BLOB_CONNECTION_STRING'),
      containerName: getDefinedEnv('FILE_UPLOAD_AZURE_BLOB_CONTAINER_NAME'),
      accountUrl: getOptionalEnv('FILE_UPLOAD_AZURE_BLOB_ACCOUNT_URL'),
      accountName: getOptionalEnv('FILE_UPLOAD_AZURE_BLOB_ACCOUNT_NAME'),
      accountKey: getDefinedEnv('FILE_UPLOAD_AZURE_BLOB_ACCOUNT_KEY'),
    },
  };
});
