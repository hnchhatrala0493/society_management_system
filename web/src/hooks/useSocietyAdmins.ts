import { useQuery } from '@tanstack/react-query';
import { societyAdmins } from '../services/superAdmin.service';

export const useSocietyAdmins = (id: string | undefined, page: number) =>
  useQuery({ queryKey: ['setup', 'administrators', id, page], queryFn: ({ signal }) => societyAdmins(id, page, signal) });
