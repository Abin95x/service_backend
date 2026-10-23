import { Global, Module } from '@nestjs/common';
import { ObjectStorage } from './application/object-storage.port';
import { UploadProcessor } from './application/upload-processor';
import { S3ObjectStorage } from './infrastructure/s3-object-storage';

@Global()
@Module({
  providers: [{ provide: ObjectStorage, useClass: S3ObjectStorage }, UploadProcessor],
  exports: [ObjectStorage, UploadProcessor],
})
export class StorageModule {}
