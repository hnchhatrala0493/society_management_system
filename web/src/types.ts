export type Session = { accessToken: string; accessExpiresIn: number; sessionId: string };
export type Society = { id: string; name: string; logo: string | null; timezone: string; role: string; customRole?: string | null; permissions: string[]; permissionVersion?: number;
  navigation?: { path: string; label: string; icon: string; group: string; permission: string }[] };
export type Bootstrap = { canSetup: boolean; platformAdmin: boolean; setupSocietyIds: string[]; administrator: { id: string; fullName: string | null; mobileNumber: string; avatar: string | null ; role: string | null }; societies: Society[]; activeSociety: Society | null; permissions: string[]; enabledModules: string[]; navigation?: Society['navigation']; requiresSocietySelection?: boolean; unreadNotificationCount: number | null };
export type Challenge = { challengeId: string; expiresIn: number; resendAfter: number; maskedMobileNumber: string };
export type SessionPage = { items: Array<{ id: string; current: boolean; device: { deviceId: string; platform: string; appVersion: string }; createdAt: string; expiresAt: string }>; nextCursor: string | null };
