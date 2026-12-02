export const devAccounts = [
  { id: 'd00000000000000000000001', mobileNumber: '+919000000001', fullName: 'Development Super Admin' },
  { id: 'd00000000000000000000002', mobileNumber: '+919000000002', fullName: 'Development Society Admin' },
  { id: 'd00000000000000000000003', mobileNumber: '+919000000003', fullName: 'Development Resident' },
  { id: 'd00000000000000000000004', mobileNumber: '+919000000004', fullName: 'Development Security Guard' },
] as const;

export const devPortalAccounts = devAccounts.slice(0, 2);
