import { Inject, Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { PrismaClient } from '@araf/database';
import { CONFIG, type AppConfig } from '../config';

export type Tx = Omit<PrismaClient, '$connect' | '$disconnect' | '$on' | '$transaction' | '$extends'>;

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  constructor(@Inject(CONFIG) config: AppConfig) {
    super({
      datasources: { db: { url: config.DATABASE_URL } },
      // Multi-step flows (partner onboarding, approvals, audit chain) issue many sequential queries with an
      // advisory-locked audit write. Over a pooled/managed database the 5s Prisma default is too tight and the
      // transaction expires mid-flight, surfacing as a generic 500. Allow ample headroom.
      transactionOptions: { maxWait: 10_000, timeout: 30_000 },
    });
  }
  async onModuleInit() {
    await this.$connect();
  }
  async onModuleDestroy() {
    await this.$disconnect();
  }
}
