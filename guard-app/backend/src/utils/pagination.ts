import { z } from 'zod';

export const MAX_PAGE_SIZE = 100;
export const paginationQuery = {
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  limit: z.coerce.number().int().min(1).max(MAX_PAGE_SIZE).default(20),
};
export type PageInput = { page: number; limit: number };

export function pageResult<T>(items: T[], total: number, { page, limit }: PageInput) {
  return { items, pagination: { page, limit, total, totalPages: Math.ceil(total / limit), hasNextPage: page * limit < total } };
}
export const skip = ({ page, limit }: PageInput) => (page - 1) * limit;
