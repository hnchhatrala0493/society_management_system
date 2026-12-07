import { apiRequest } from './api';

/* Society notices. The server decides which notices this resident may see and keeps the read status. */
export const noticeCategories = ['General', 'Maintenance', 'Meeting', 'Festival / Event', 'Emergency', 'Water / Electricity', 'Security', 'Billing', 'Other'] as const;
export type NoticeAttachment = { id: string; name: string; mime: string; bytes: number };
export type SocietyNotice = { id: string; title: string; description: string; category: string | null; priority: 'NORMAL' | 'IMPORTANT' | 'URGENT'; isPinned: boolean; publishAt: string; expiryAt: string | null;
  attachments: NoticeAttachment[]; read: boolean };
export type Pagination = { page: number; limit: number; total: number; hasMore: boolean };
export type NoticeQuery = { page: number; category?: string; priority?: string; unread?: string; search?: string };

/** Query string without empty values. */
export const query = (values: Record<string, string | number | undefined>) => '?' + Object.entries(values).flatMap(([key, value]) => value === undefined || value === '' ? [] : [key + '=' + encodeURIComponent(value)]).join('&');
const base = '/resident/notices';
export const listNotices = (input: NoticeQuery, signal?: AbortSignal) => apiRequest<{ items: SocietyNotice[]; unreadCount: number; pagination: Pagination }>(base + query({ ...input, limit: 20 }), { signal });
export const getNotice = (id: string, signal?: AbortSignal) => apiRequest<SocietyNotice>(base + '/' + id, { signal });
export const markNoticeRead = (id: string) => apiRequest(base + '/' + id + '/read', { method: 'POST', body: '{}' });
export const noticeAttachmentPath = (id: string, attachmentId: string) => base + '/' + id + '/attachments/' + attachmentId;
