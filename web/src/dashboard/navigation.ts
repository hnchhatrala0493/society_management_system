import { BellRing, BookUser, Building2, CalendarDays, CarFront, ChartNoAxesColumn, ClipboardCheck, HandHelping, LayoutDashboard, PackageOpen, ReceiptIndianRupee, ShieldCheck, Users, UsersRound, Wrench } from 'lucide-react';
import type { Society } from '../types';

const icons = { BellRing, BookUser, Building2, CalendarDays, CarFront, ChartNoAxesColumn, ClipboardCheck, HandHelping, LayoutDashboard,
  PackageOpen, ReceiptIndianRupee, ShieldCheck, Users, UsersRound, Wrench };

export const navigation = (society: Society) => (society.navigation ?? []).flatMap(item => {
  const icon = Object.hasOwn(icons, item.icon) ? icons[item.icon as keyof typeof icons] : undefined;
  return icon ? [{ ...item, icon }] : [];
});
