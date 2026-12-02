import { useQuery } from '@tanstack/react-query';
import { societyStatistics } from '../services/superAdmin.service';

export const useSocietyStatistics = (id: string, enabled: boolean) =>
  useQuery({ queryKey: ['setup', id, 'statistics'], enabled, queryFn: ({ signal }) => societyStatistics(id, signal) });
