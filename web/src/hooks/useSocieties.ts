import { useQuery } from '@tanstack/react-query';
import { listSocieties, type SocietyFilter } from '../services/superAdmin.service';

export const useSocieties = (platform: boolean, filter: SocietyFilter) =>
  useQuery({ queryKey: ['setup', 'list', platform, filter], queryFn: ({ signal }) => listSocieties(platform, filter, signal) });
