import { SaveTxnTemplateBody } from '@rise/shared/schemas';
import { Hono } from 'hono';
import {
  categoryIdsExist,
  deleteTxnTemplate,
  getAccount,
  listTxnTemplates,
  saveTxnTemplate,
} from '../db';
import type { AppEnv } from '../env';
import { AppError } from '../lib/errors';
import { body } from '../lib/validate';

export const txnTemplates = new Hono<AppEnv>();

txnTemplates.get('/', async (c) => c.json(await listTxnTemplates(c.get('userId'), c.env.DB)));

txnTemplates.post('/', async (c) => {
  const userId = c.get('userId');
  const b = await body(c, SaveTxnTemplateBody);
  if (!(await getAccount(userId, c.env.DB, b.accountId)))
    throw new AppError(404, 'NOT_FOUND', 'Account not found');
  if (b.categoryId && !(await categoryIdsExist(userId, c.env.DB, [b.categoryId])))
    throw new AppError(404, 'NOT_FOUND', 'Category not found');
  await saveTxnTemplate(userId, c.env.DB, b);
  return c.body(null, 204);
});

txnTemplates.delete('/:id', async (c) => {
  if (!(await deleteTxnTemplate(c.get('userId'), c.env.DB, c.req.param('id'))))
    throw new AppError(404, 'NOT_FOUND', 'Template not found');
  return c.body(null, 204);
});
