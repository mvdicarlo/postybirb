import { and, isNotNull, lt, or, sql } from 'drizzle-orm';
import { getDatabase } from '../database';
import { UnitOfWork } from '../entities/unit-of-work.entity';
import { UnitOfWorkSchema } from '../schemas';
import { EntityRepository } from './base/entity-repository';

export class UnitOfWorkRepository extends EntityRepository<
  'UnitOfWorkSchema',
  UnitOfWork
> {
  constructor() {
    super({
      schemaKey: 'UnitOfWorkSchema',
      table: UnitOfWorkSchema,
      query: getDatabase().query.UnitOfWorkSchema,
      EntityClass: UnitOfWork,
    });
  }

  public async clearOldPostingData(cutoff: string): Promise<number> {
    const { table } = this;
    const result = await this.db
      .update(table)
      .set({
        data: null,
        response: sql`nullif(
          json_patch('{}', json_object(
            'sourceUrl', json_extract(${table.response}, '$.sourceUrl'),
            'sourceUrls', json_extract(${table.response}, '$.sourceUrls')
          )),
          '{}'
        )`,
        // Retention maintenance must not make historical work look recent.
        updatedAt: table.updatedAt,
      })
      .where(
        and(
          lt(table.updatedAt, cutoff),
          or(
            isNotNull(table.data),
            sql`json_remove(${table.response}, '$.sourceUrl', '$.sourceUrls') <> '{}'`,
          ),
        ),
      );
    return result.changes;
  }
}