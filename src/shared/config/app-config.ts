import { Global, Module } from '@nestjs/common';
import { Env, loadEnv } from './env';

/** Injection token for validated environment config. Inject with `@Inject(APP_CONFIG)`. */
export const APP_CONFIG = Symbol('APP_CONFIG');
export type AppConfig = Env;

@Global()
@Module({
  providers: [{ provide: APP_CONFIG, useFactory: () => loadEnv() }],
  exports: [APP_CONFIG],
})
export class AppConfigModule {}
