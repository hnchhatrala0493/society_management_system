import { useQuery } from '@tanstack/react-query';
import { societyDetails } from '../services/superAdmin.service';

export const useSocietyDetails = (id: string | undefined, platform: boolean) =>
  useQuery({ queryKey: ['setup', 'detail', platform, id], enabled: Boolean(id), queryFn: ({ signal }) => societyDetails(id!, platform, signal) });
